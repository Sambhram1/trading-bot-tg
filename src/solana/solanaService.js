const { 
  Connection, 
  PublicKey, 
  Keypair, 
  Transaction,
  SystemProgram,
  LAMPORTS_PER_SOL,
  sendAndConfirmTransaction,
  clusterApiUrl
} = require('@solana/web3.js');
const {
  getAssociatedTokenAddress,
  getAccount,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID
} = require('@solana/spl-token');
const { Metaplex, keypairIdentity } = require('@metaplex-foundation/js');
const bs58 = require('bs58');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class SolanaService {
  constructor() {
    this.connection = null;
    this.wsConnection = null;
    this.metaplex = null;
    this.isInitialized = false;
    
    // Pump.fun program constants
    this.PUMP_FUN_PROGRAM_ID = new PublicKey(
      process.env.PUMP_FUN_PROGRAM_ID || '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
    );
    this.PUMP_FUN_AUTHORITY = new PublicKey(
      process.env.PUMP_FUN_AUTHORITY || 'Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1'
    );
    
    // Common token mints
    this.WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
    this.USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  }

  async initialize() {
    try {
      // Initialize RPC connection
      const rpcUrl = process.env.SOLANA_RPC_URL || clusterApiUrl('mainnet-beta');
      this.connection = new Connection(rpcUrl, {
        commitment: 'confirmed',
        wsEndpoint: process.env.SOLANA_WS_URL
      });

      // Test connection
      const version = await this.connection.getVersion();
      logger.info(`Connected to Solana RPC: ${rpcUrl} (version: ${version['solana-core']})`);

      // Initialize WebSocket connection for real-time updates
      if (process.env.SOLANA_WS_URL) {
        this.wsConnection = new Connection(process.env.SOLANA_WS_URL, 'confirmed');
      }

      // Initialize Metaplex for metadata
      this.metaplex = new Metaplex(this.connection);

      this.isInitialized = true;
      logger.info('Solana service initialized successfully');
      return true;

    } catch (error) {
      logger.error('Failed to initialize Solana service:', error);
      throw error;
    }
  }

  getConnection() {
    if (!this.isInitialized) {
      throw new Error('Solana service not initialized');
    }
    return this.connection;
  }

  // Validate Solana address
  isValidAddress(address) {
    try {
      new PublicKey(address);
      return true;
    } catch {
      return false;
    }
  }

  // Generate new keypair
  generateKeypair() {
    return Keypair.generate();
  }

  // Get keypair from private key
  getKeypairFromPrivateKey(privateKeyString) {
    try {
      // Handle different private key formats
      let secretKey;
      
      if (privateKeyString.startsWith('[') && privateKeyString.endsWith(']')) {
        // Array format: [1,2,3,...]
        secretKey = new Uint8Array(JSON.parse(privateKeyString));
      } else if (privateKeyString.length === 128) {
        // Hex format
        secretKey = new Uint8Array(Buffer.from(privateKeyString, 'hex'));
      } else {
        // Base58 format
        secretKey = bs58.decode(privateKeyString);
      }
      
      return Keypair.fromSecretKey(secretKey);
    } catch (error) {
      logger.error('Error creating keypair from private key:', error);
      throw new Error('Invalid private key format');
    }
  }

  // Get SOL balance
  async getSOLBalance(publicKey) {
    try {
      const balance = await this.connection.getBalance(new PublicKey(publicKey));
      return balance / LAMPORTS_PER_SOL;
    } catch (error) {
      logger.error('Error getting SOL balance:', error);
      throw error;
    }
  }

  // Get SPL token balance
  async getTokenBalance(walletAddress, tokenMint) {
    try {
      const walletPubkey = new PublicKey(walletAddress);
      const tokenMintPubkey = new PublicKey(tokenMint);
      
      const associatedTokenAddress = await getAssociatedTokenAddress(
        tokenMintPubkey,
        walletPubkey
      );

      const account = await getAccount(this.connection, associatedTokenAddress);
      return {
        mint: tokenMint,
        amount: account.amount.toString(),
        decimals: account.mint ? await this.getTokenDecimals(tokenMint) : 6
      };
    } catch (error) {
      // Account doesn't exist (0 balance)
      return {
        mint: tokenMint,
        amount: '0',
        decimals: 6
      };
    }
  }

  // Get token decimals
  async getTokenDecimals(mintAddress) {
    try {
      const mintInfo = await this.connection.getParsedAccountInfo(new PublicKey(mintAddress));
      if (mintInfo.value?.data?.parsed?.info?.decimals !== undefined) {
        return mintInfo.value.data.parsed.info.decimals;
      }
      return 6; // Default for most tokens
    } catch (error) {
      logger.error('Error getting token decimals:', error);
      return 6;
    }
  }

  // Get token metadata
  async getTokenMetadata(mintAddress) {
    try {
      const mintPubkey = new PublicKey(mintAddress);
      
      // Try to get metadata using Metaplex
      try {
        const nft = await this.metaplex.nfts().findByMint({ mintAddress: mintPubkey });
        
        return {
          mint: mintAddress,
          name: nft.name || 'Unknown',
          symbol: nft.symbol || 'UNKNOWN',
          description: nft.json?.description || '',
          image: nft.json?.image || '',
          website: nft.json?.external_url || '',
          twitter: nft.json?.attributes?.find(attr => attr.trait_type === 'twitter')?.value || '',
          telegram: nft.json?.attributes?.find(attr => attr.trait_type === 'telegram')?.value || ''
        };
      } catch (metaplexError) {
        logger.warn(`Could not fetch metadata via Metaplex for ${mintAddress}:`, metaplexError.message);
      }

      // Fallback: try to get basic mint info
      const mintInfo = await this.connection.getParsedAccountInfo(mintPubkey);
      if (mintInfo.value?.data?.parsed?.info) {
        const info = mintInfo.value.data.parsed.info;
        return {
          mint: mintAddress,
          name: 'Unknown Token',
          symbol: 'UNKNOWN',
          decimals: info.decimals,
          supply: info.supply,
          mintAuthority: info.mintAuthority,
          freezeAuthority: info.freezeAuthority
        };
      }

      return null;
    } catch (error) {
      logger.error(`Error getting token metadata for ${mintAddress}:`, error);
      return null;
    }
  }

  // Monitor wallet for transactions
  async monitorWallet(walletAddress, callback) {
    try {
      const publicKey = new PublicKey(walletAddress);
      
      logger.info(`Starting to monitor wallet: ${walletAddress}`);
      
      // Subscribe to account changes
      const subscriptionId = this.connection.onAccountChange(
        publicKey,
        (accountInfo, context) => {
          callback({
            type: 'account_change',
            publicKey: walletAddress,
            accountInfo,
            context
          });
        },
        'confirmed'
      );

      // Get recent transactions
      const signatures = await this.connection.getSignaturesForAddress(
        publicKey,
        { limit: 10 },
        'confirmed'
      );

      // Subscribe to new transactions
      // Note: Solana doesn't have direct transaction monitoring, 
      // so we need to poll or use account change notifications
      
      return {
        subscriptionId,
        unsubscribe: () => {
          this.connection.removeAccountChangeListener(subscriptionId);
        }
      };

    } catch (error) {
      logger.error('Error monitoring wallet:', error);
      throw error;
    }
  }

  // Get transaction details
  async getTransaction(signature) {
    try {
      const transaction = await this.connection.getParsedTransaction(
        signature,
        {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0
        }
      );
      return transaction;
    } catch (error) {
      logger.error(`Error getting transaction ${signature}:`, error);
      return null;
    }
  }

  // Get recent transactions for a wallet
  async getWalletTransactions(walletAddress, limit = 10) {
    try {
      const publicKey = new PublicKey(walletAddress);
      
      const signatures = await this.connection.getSignaturesForAddress(
        publicKey,
        { limit },
        'confirmed'
      );

      const transactions = [];
      for (const sig of signatures) {
        const tx = await this.getTransaction(sig.signature);
        if (tx) {
          transactions.push({
            signature: sig.signature,
            slot: sig.slot,
            blockTime: sig.blockTime,
            transaction: tx
          });
        }
      }

      return transactions;
    } catch (error) {
      logger.error('Error getting wallet transactions:', error);
      return [];
    }
  }

  // Check if transaction is Pump.fun related
  isPumpFunTransaction(transaction) {
    if (!transaction || !transaction.transaction) return false;

    const tx = transaction.transaction;
    
    // Check if transaction involves Pump.fun program
    const accountKeys = tx.message?.accountKeys || [];
    const programIds = accountKeys
      .filter(key => key.executable)
      .map(key => key.pubkey?.toString());

    return programIds.includes(this.PUMP_FUN_PROGRAM_ID.toString());
  }

  // Parse Pump.fun transaction
  async parsePumpFunTransaction(transaction) {
    try {
      if (!this.isPumpFunTransaction(transaction)) {
        return null;
      }

      const tx = transaction.transaction;
      const preBalances = tx.meta?.preBalances || [];
      const postBalances = tx.meta?.postBalances || [];
      const accountKeys = tx.message?.accountKeys || [];

      // Find SOL change (simple heuristic)
      let solChange = 0;
      for (let i = 0; i < preBalances.length; i++) {
        const change = (postBalances[i] || 0) - preBalances[i];
        if (Math.abs(change) > 1000000) { // > 0.001 SOL
          solChange = change / LAMPORTS_PER_SOL;
          break;
        }
      }

      // Extract token information from logs or account changes
      const logs = tx.meta?.logMessages || [];
      let tokenMint = null;
      let tokenAmount = null;
      let tradeType = solChange > 0 ? 'sell' : 'buy';

      // Look for token transfers in inner instructions
      const innerInstructions = tx.meta?.innerInstructions || [];
      for (const inner of innerInstructions) {
        for (const instruction of inner.instructions) {
          if (instruction.program === 'spl-token' && instruction.parsed?.type === 'transfer') {
            const info = instruction.parsed.info;
            tokenMint = info.mint;
            tokenAmount = info.amount;
            break;
          }
        }
      }

      if (!tokenMint) {
        // Try to extract from account keys or logs
        for (const log of logs) {
          const mintMatch = log.match(/[A-Za-z0-9]{32,}/);
          if (mintMatch && this.isValidAddress(mintMatch[0])) {
            tokenMint = mintMatch[0];
            break;
          }
        }
      }

      return {
        type: tradeType,
        solAmount: Math.abs(solChange),
        tokenMint,
        tokenAmount,
        signature: transaction.signature,
        slot: transaction.slot,
        blockTime: transaction.blockTime,
        logs
      };

    } catch (error) {
      logger.error('Error parsing Pump.fun transaction:', error);
      return null;
    }
  }

  // Get current slot
  async getCurrentSlot() {
    try {
      return await this.connection.getSlot();
    } catch (error) {
      logger.error('Error getting current slot:', error);
      return 0;
    }
  }

  // Get signature status
  async getSignatureStatus(signature) {
    try {
      const status = await this.connection.getSignatureStatus(signature);
      return status;
    } catch (error) {
      logger.error('Error getting signature status:', error);
      return null;
    }
  }

  // Send transaction
  async sendTransaction(transaction, signers, options = {}) {
    try {
      const signature = await sendAndConfirmTransaction(
        this.connection,
        transaction,
        signers,
        {
          commitment: 'confirmed',
          ...options
        }
      );
      
      logger.info(`Transaction sent: ${signature}`);
      return signature;
    } catch (error) {
      logger.error('Error sending transaction:', error);
      throw error;
    }
  }

  // Get minimum rent for account
  async getMinimumBalanceForRentExemption(dataLength) {
    try {
      return await this.connection.getMinimumBalanceForRentExemption(dataLength);
    } catch (error) {
      logger.error('Error getting minimum rent exemption:', error);
      throw error;
    }
  }

  // Get recent blockhash
  async getRecentBlockhash() {
    try {
      const { blockhash } = await this.connection.getLatestBlockhash('confirmed');
      return blockhash;
    } catch (error) {
      logger.error('Error getting recent blockhash:', error);
      throw error;
    }
  }

  // Subscribe to program logs
  subscribeToProgram(programId, callback) {
    try {
      const pubkey = new PublicKey(programId);
      
      const subscriptionId = this.connection.onLogs(
        pubkey,
        (logs, context) => {
          callback(logs, context);
        },
        'confirmed'
      );

      logger.info(`Subscribed to program logs: ${programId}`);
      
      return {
        subscriptionId,
        unsubscribe: () => {
          this.connection.removeOnLogsListener(subscriptionId);
          logger.info(`Unsubscribed from program logs: ${programId}`);
        }
      };

    } catch (error) {
      logger.error('Error subscribing to program:', error);
      throw error;
    }
  }

  // Get token accounts for wallet
  async getTokenAccountsByOwner(walletAddress) {
    try {
      const publicKey = new PublicKey(walletAddress);
      
      const response = await this.connection.getParsedTokenAccountsByOwner(
        publicKey,
        {
          programId: TOKEN_PROGRAM_ID
        }
      );

      return response.value.map(account => ({
        pubkey: account.pubkey.toString(),
        mint: account.account.data.parsed.info.mint,
        amount: account.account.data.parsed.info.tokenAmount.amount,
        decimals: account.account.data.parsed.info.tokenAmount.decimals,
        uiAmount: account.account.data.parsed.info.tokenAmount.uiAmount
      }));

    } catch (error) {
      logger.error('Error getting token accounts:', error);
      return [];
    }
  }

  // Calculate priority fee
  calculatePriorityFee(computeUnits = 200000, priorityLevel = 'medium') {
    const baseFee = {
      low: 1,      // 1 microlamport
      medium: 5,   // 5 microlamports  
      high: 10,    // 10 microlamports
      turbo: 50    // 50 microlamports
    };

    const feePerUnit = baseFee[priorityLevel] || baseFee.medium;
    return Math.ceil((computeUnits * feePerUnit) / 1_000_000 * LAMPORTS_PER_SOL);
  }
}

module.exports = new SolanaService();