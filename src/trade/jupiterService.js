const { Connection, PublicKey, VersionedTransaction } = require('@solana/web3.js');
const { Jupiter } = require('@jup-ag/core');
const solanaService = require('../solana/solanaService');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class JupiterService {
  constructor() {
    this.connection = null;
    this.jupiter = null;
    this.initialized = false;
  }

  async initialize() {
    if (this.initialized) return;

    try {
      this.connection = solanaService.connection;
      
      // Initialize Jupiter
      this.jupiter = await Jupiter.load({
        connection: this.connection,
        cluster: 'mainnet-beta',
        user: null, // Will be set per transaction
        wrapUnwrapSOL: true,
        useCache: true,
        // Enable strict token list for security
        restrictIntermediateTokens: true
      });

      this.initialized = true;
      logger.info('Jupiter service initialized successfully');

    } catch (error) {
      logger.error('Failed to initialize Jupiter service:', error);
      throw error;
    }
  }

  async getQuote(inputMint, outputMint, amount, slippageBps = 50) {
    try {
      if (!this.initialized) await this.initialize();

      const inputToken = new PublicKey(inputMint);
      const outputToken = new PublicKey(outputMint);

      // Get routes from Jupiter
      const routes = await this.jupiter.computeRoutes({
        inputMint: inputToken,
        outputMint: outputToken,
        amount: amount,
        slippageBps: slippageBps,
        forceFetch: true
      });

      if (!routes || !routes.routesInfos || routes.routesInfos.length === 0) {
        throw new Error('No routes found for this trade');
      }

      // Get the best route
      const bestRoute = routes.routesInfos[0];

      const quote = {
        inputMint: inputMint,
        outputMint: outputMint,
        inputAmount: amount.toString(),
        outputAmount: bestRoute.outAmount.toString(),
        priceImpactPct: bestRoute.priceImpactPct,
        marketInfos: bestRoute.marketInfos,
        route: bestRoute,
        slippageBps: slippageBps
      };

      logger.info(`Quote: ${amount} ${inputMint} → ${bestRoute.outAmount} ${outputMint}`);
      return quote;

    } catch (error) {
      logger.error('Error getting Jupiter quote:', error);
      throw error;
    }
  }

  async executeSwap(userWallet, quote, options = {}) {
    try {
      if (!this.initialized) await this.initialize();

      const {
        computeUnitPriceMicroLamports = 1000,
        priorityFeeMultiplier = 1.1,
        dynamicComputeUnitLimit = true
      } = options;

      // Get swap transaction from Jupiter
      const { swapTransaction } = await this.jupiter.exchange({
        routeInfo: quote.route,
        userPublicKey: new PublicKey(userWallet.publicKey),
        wrapUnwrapSOL: true,
        computeUnitPriceMicroLamports,
        priorityFeeMultiplier,
        dynamicComputeUnitLimit
      });

      // Deserialize the transaction
      const swapTransactionBuf = Buffer.from(swapTransaction, 'base64');
      const transaction = VersionedTransaction.deserialize(swapTransactionBuf);

      // Sign the transaction
      transaction.sign([userWallet]);

      // Send transaction
      const signature = await this.connection.sendRawTransaction(
        transaction.serialize(),
        {
          skipPreflight: false,
          preflightCommitment: 'confirmed',
          maxRetries: 3
        }
      );

      logger.info(`Swap transaction sent: ${signature}`);

      // Wait for confirmation
      const confirmation = await this.connection.confirmTransaction(
        signature,
        'confirmed'
      );

      if (confirmation.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      }

      logger.info(`Swap confirmed: ${signature}`);

      return {
        signature,
        success: true,
        quote,
        confirmation
      };

    } catch (error) {
      logger.error('Error executing swap:', error);
      throw error;
    }
  }

  // Execute a copy trade
  async executeCopyTrade(followerWallet, originalTrade, copyAmount, options = {}) {
    try {
      const { maxSlippageBps = 100, priorityFeeMultiplier = 1.2 } = options;

      logger.info(
        `Executing copy trade: ${originalTrade.type} ${originalTrade.tokenSymbol} ` +
        `for ${copyAmount} SOL`
      );

      let inputMint, outputMint, amount;

      if (originalTrade.type === 'buy') {
        // Copy buy: SOL → Token
        inputMint = 'So11111111111111111111111111111111111111112'; // Wrapped SOL
        outputMint = originalTrade.tokenMint;
        amount = Math.floor(copyAmount * 1e9); // Convert SOL to lamports
      } else {
        // Copy sell: Token → SOL
        inputMint = originalTrade.tokenMint;
        outputMint = 'So11111111111111111111111111111111111111112'; // Wrapped SOL
        
        // For sell orders, we need to get the token balance
        const tokenBalance = await solanaService.getTokenBalance(
          followerWallet.publicKey.toString(),
          originalTrade.tokenMint
        );
        
        if (tokenBalance === 0) {
          throw new Error(`No ${originalTrade.tokenSymbol} tokens to sell`);
        }
        
        // Calculate amount to sell based on copy percentage
        const sellPercentage = copyAmount; // In this case, copyAmount represents percentage
        amount = Math.floor(tokenBalance * sellPercentage / 100);
      }

      // Get quote
      const quote = await this.getQuote(inputMint, outputMint, amount, maxSlippageBps);

      // Check minimum output (prevent sandwich attacks)
      if (originalTrade.type === 'buy') {
        const expectedTokens = parseFloat(originalTrade.tokenAmount || '0');
        const actualTokens = parseFloat(quote.outputAmount) / 1e6; // Assuming 6 decimals
        
        if (expectedTokens > 0 && actualTokens < expectedTokens * 0.9) {
          logger.warn('Token output significantly lower than expected, skipping trade');
          throw new Error('Unfavorable trade conditions detected');
        }
      }

      // Execute the swap
      const result = await this.executeSwap(followerWallet, quote, {
        priorityFeeMultiplier,
        computeUnitPriceMicroLamports: 2000 // Higher priority for copy trades
      });

      return {
        ...result,
        originalTrade,
        copyAmount,
        tradeType: originalTrade.type
      };

    } catch (error) {
      logger.error('Error executing copy trade:', error);
      throw error;
    }
  }

  // Get token price in SOL
  async getTokenPrice(tokenMint) {
    try {
      const solMint = 'So11111111111111111111111111111111111111112';
      const amount = 1e6; // 1 token (assuming 6 decimals)

      const quote = await this.getQuote(tokenMint, solMint, amount, 50);
      const priceInSOL = parseFloat(quote.outputAmount) / 1e9; // Convert lamports to SOL

      return priceInSOL;
    } catch (error) {
      logger.error(`Error getting token price for ${tokenMint}:`, error);
      return 0;
    }
  }

  // Get SOL price in USD (using a reference token like USDC)
  async getSOLPriceUSD() {
    try {
      const solMint = 'So11111111111111111111111111111111111111112';
      const usdcMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // USDC
      const amount = 1e9; // 1 SOL in lamports

      const quote = await this.getQuote(solMint, usdcMint, amount, 50);
      const priceInUSDC = parseFloat(quote.outputAmount) / 1e6; // USDC has 6 decimals

      return priceInUSDC;
    } catch (error) {
      logger.error('Error getting SOL price in USD:', error);
      return 0;
    }
  }

  // Check if trading pair exists
  async checkTradingPair(inputMint, outputMint) {
    try {
      const testAmount = 1000; // Small test amount
      
      const routes = await this.jupiter.computeRoutes({
        inputMint: new PublicKey(inputMint),
        outputMint: new PublicKey(outputMint),
        amount: testAmount,
        slippageBps: 300, // 3% slippage for test
        forceFetch: true
      });

      return routes && routes.routesInfos && routes.routesInfos.length > 0;
    } catch (error) {
      return false;
    }
  }

  // Validate trade before execution
  async validateTrade(inputMint, outputMint, amount, userWallet) {
    try {
      // Check if tokens exist and are tradeable
      const pairExists = await this.checkTradingPair(inputMint, outputMint);
      if (!pairExists) {
        throw new Error('Trading pair not available');
      }

      // Check user balance
      let userBalance;
      if (inputMint === 'So11111111111111111111111111111111111111112') {
        // SOL balance
        userBalance = await solanaService.getBalance(userWallet.publicKey.toString());
        userBalance = userBalance * 1e9; // Convert to lamports
      } else {
        // Token balance
        userBalance = await solanaService.getTokenBalance(
          userWallet.publicKey.toString(),
          inputMint
        );
      }

      if (userBalance < amount) {
        throw new Error('Insufficient balance for trade');
      }

      // Get quote to validate trade size and slippage
      const quote = await this.getQuote(inputMint, outputMint, amount, 100);
      
      if (quote.priceImpactPct > 5) { // 5% price impact threshold
        logger.warn(`High price impact detected: ${quote.priceImpactPct}%`);
      }

      return {
        valid: true,
        quote,
        userBalance,
        priceImpact: quote.priceImpactPct
      };

    } catch (error) {
      logger.error('Trade validation failed:', error);
      return {
        valid: false,
        error: error.message
      };
    }
  }

  // Get available tokens for trading
  async getAvailableTokens() {
    try {
      if (!this.initialized) await this.initialize();

      // Jupiter maintains a list of tradeable tokens
      const tokens = this.jupiter.getTokenMap();
      
      // Filter for verified tokens with good liquidity
      const verifiedTokens = Array.from(tokens.values())
        .filter(token => 
          token.verified === true &&
          token.chainId === 101 // Mainnet
        )
        .sort((a, b) => (b.dailyVolume || 0) - (a.dailyVolume || 0));

      return verifiedTokens.slice(0, 100); // Top 100 tokens
    } catch (error) {
      logger.error('Error getting available tokens:', error);
      return [];
    }
  }

  // Get transaction history for a wallet
  async getSwapHistory(walletAddress, limit = 20) {
    try {
      const transactions = await solanaService.getWalletTransactions(walletAddress, limit);
      
      // Filter for Jupiter/swap transactions
      const swapTxs = transactions.filter(tx => {
        return this.isJupiterTransaction(tx);
      });

      return swapTxs;
    } catch (error) {
      logger.error('Error getting swap history:', error);
      return [];
    }
  }

  isJupiterTransaction(transaction) {
    try {
      // Check if transaction involves Jupiter program
      const jupiterProgramIds = [
        'JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB',
        'JUP2jxvXaqu7NQY1GmNF4m1vodw12LVXYxbFL2uJvfo'
      ];

      const accountKeys = transaction.transaction?.message?.accountKeys || [];
      
      return accountKeys.some(key => 
        jupiterProgramIds.includes(key.toString())
      );
    } catch (error) {
      return false;
    }
  }

  // Emergency stop all pending transactions
  async emergencyStop() {
    try {
      logger.warn('Emergency stop activated for Jupiter service');
      // In a real implementation, you might want to cancel pending transactions
      // For now, we'll just log the event
      return true;
    } catch (error) {
      logger.error('Error during emergency stop:', error);
      return false;
    }
  }

  getStatus() {
    return {
      initialized: this.initialized,
      connectionStatus: this.connection ? 'connected' : 'disconnected',
      jupiterLoaded: !!this.jupiter
    };
  }
}

module.exports = new JupiterService();