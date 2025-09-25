const web3Service = require('./web3Service');
const { Trade, Trader, User, CopyTrade } = require('../db/models');
const winston = require('winston');
const EventEmitter = require('events');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class TradeMonitor extends EventEmitter {
  constructor() {
    super();
    this.isMonitoring = false;
    this.monitoredWallets = new Set();
    this.intervals = new Map();
  }

  async start() {
    if (this.isMonitoring) {
      logger.warn('Trade monitor is already running');
      return;
    }

    try {
      // Get all active traders
      const traders = await Trader.find({ isActive: true });
      
      // Start monitoring each trader's wallet
      for (const trader of traders) {
        await this.startWalletMonitoring(trader);
      }

      this.isMonitoring = true;
      logger.info(`Started monitoring ${traders.length} trader wallets`);

      // Set up periodic check for new traders
      this.setupPeriodicCheck();

    } catch (error) {
      logger.error('Failed to start trade monitor:', error);
      throw error;
    }
  }

  stop() {
    if (!this.isMonitoring) return;

    // Clear all intervals
    for (const [wallet, interval] of this.intervals) {
      clearInterval(interval);
    }
    this.intervals.clear();
    this.monitoredWallets.clear();

    // Clear periodic check
    if (this.periodicCheckInterval) {
      clearInterval(this.periodicCheckInterval);
    }

    this.isMonitoring = false;
    logger.info('Trade monitor stopped');
  }

  async startWalletMonitoring(trader) {
    if (this.monitoredWallets.has(trader.walletAddress)) {
      return;
    }

    try {
      logger.info(`Starting monitoring for trader: ${trader.name} (${trader.walletAddress})`);

      // Monitor on Ethereum
      await this.monitorWalletOnNetwork(trader, 'ethereum');
      
      // Monitor on BSC
      await this.monitorWalletOnNetwork(trader, 'bsc');

      this.monitoredWallets.add(trader.walletAddress);

    } catch (error) {
      logger.error(`Failed to start monitoring wallet ${trader.walletAddress}:`, error);
    }
  }

  async monitorWalletOnNetwork(trader, network) {
    try {
      const provider = web3Service.getProvider(network);
      let lastCheckedBlock = await provider.getBlockNumber();

      // Set up interval to check for new transactions
      const checkInterval = setInterval(async () => {
        try {
          const currentBlock = await provider.getBlockNumber();
          
          if (currentBlock > lastCheckedBlock) {
            await this.checkBlocksForTrades(
              trader,
              network,
              lastCheckedBlock + 1,
              currentBlock
            );
            lastCheckedBlock = currentBlock;
          }
        } catch (error) {
          logger.error(`Error checking blocks for ${trader.walletAddress} on ${network}:`, error);
        }
      }, parseInt(process.env.TRADE_CHECK_INTERVAL) || 15000);

      this.intervals.set(`${trader.walletAddress}_${network}`, checkInterval);

    } catch (error) {
      logger.error(`Failed to monitor wallet on ${network}:`, error);
    }
  }

  async checkBlocksForTrades(trader, network, fromBlock, toBlock) {
    try {
      const provider = web3Service.getProvider(network);
      
      // Check blocks for transactions from the trader's wallet
      for (let blockNum = fromBlock; blockNum <= toBlock; blockNum++) {
        const block = await provider.getBlock(blockNum, true);
        
        if (!block || !block.transactions) continue;

        for (const tx of block.transactions) {
          if (tx.from && tx.from.toLowerCase() === trader.walletAddress.toLowerCase()) {
            await this.analyzePotentialTrade(trader, tx, network, blockNum);
          }
        }
      }
    } catch (error) {
      logger.error(`Error checking blocks ${fromBlock}-${toBlock}:`, error);
    }
  }

  async analyzePotentialTrade(trader, transaction, network, blockNumber) {
    try {
      // Get transaction receipt for detailed analysis
      const receipt = await web3Service.getTransactionReceipt(transaction.hash, network);
      
      if (!receipt || receipt.status !== 1) {
        return; // Failed transaction
      }

      // Check if this is a DEX trade by analyzing logs
      const tradeInfo = await this.extractTradeInfo(receipt, transaction);
      
      if (tradeInfo) {
        // This is a potential trade - save and process
        await this.processTrade(trader, tradeInfo, transaction, receipt, network);
      }

    } catch (error) {
      logger.error(`Error analyzing transaction ${transaction.hash}:`, error);
    }
  }

  async extractTradeInfo(receipt, transaction) {
    try {
      const trades = web3Service.parseTradeFromTransaction(receipt);
      
      if (trades.length === 0) return null;

      // Look for token swaps (multiple transfers)
      const transfers = trades.filter(t => t.type === 'transfer');
      
      if (transfers.length < 2) return null;

      // Identify input and output tokens
      const fromTrader = transfers.filter(t => t.from.toLowerCase() === transaction.from.toLowerCase());
      const toTrader = transfers.filter(t => t.to.toLowerCase() === transaction.from.toLowerCase());

      if (fromTrader.length === 0 && toTrader.length === 0) return null;

      // Determine trade type and details
      let tradeType, tokenIn, tokenOut, amountIn, amountOut;

      if (fromTrader.length > 0 && toTrader.length > 0) {
        // Likely a swap
        tradeType = 'swap';
        const outTransfer = fromTrader[0];
        const inTransfer = toTrader[0];
        
        tokenIn = inTransfer.token;
        tokenOut = outTransfer.token;
        amountIn = inTransfer.amount;
        amountOut = outTransfer.amount;
      } else if (fromTrader.length > 0) {
        // Selling
        tradeType = 'sell';
        tokenOut = fromTrader[0].token;
        amountOut = fromTrader[0].amount;
      } else {
        // Buying  
        tradeType = 'buy';
        tokenIn = toTrader[0].token;
        amountIn = toTrader[0].amount;
      }

      return {
        type: tradeType,
        tokenIn,
        tokenOut,
        amountIn,
        amountOut,
        transfers
      };

    } catch (error) {
      logger.error('Error extracting trade info:', error);
      return null;
    }
  }

  async processTrade(trader, tradeInfo, transaction, receipt, network) {
    try {
      // Get token information
      let tokenSymbol = 'UNKNOWN';
      let tokenName = 'Unknown Token';
      let priceUSD = 0;

      const tokenAddress = tradeInfo.tokenOut || tradeInfo.tokenIn;
      
      if (tokenAddress) {
        try {
          const tokenInfo = await web3Service.getTokenInfo(tokenAddress, network);
          tokenSymbol = tokenInfo.symbol;
          tokenName = tokenInfo.name;
          
          // Get price from external API (implement price service)
          priceUSD = await this.getTokenPrice(tokenAddress, tokenSymbol);
        } catch (error) {
          logger.warn(`Failed to get token info for ${tokenAddress}:`, error);
        }
      }

      // Check if trade already exists
      const existingTrade = await Trade.findOne({ txHash: transaction.hash });
      if (existingTrade) return;

      // Create trade record
      const trade = new Trade({
        traderAddress: trader.walletAddress,
        traderId: trader._id,
        txHash: transaction.hash,
        blockNumber: receipt.blockNumber,
        type: tradeInfo.type === 'sell' ? 'sell' : 'buy',
        tokenAddress,
        tokenSymbol,
        tokenName,
        amount: tradeInfo.amountOut || tradeInfo.amountIn,
        priceUSD,
        valueUSD: priceUSD * parseFloat(tradeInfo.amountOut || tradeInfo.amountIn || '0'),
        gasUsed: receipt.gasUsed.toString(),
        gasPrice: transaction.gasPrice?.toString(),
        timestamp: new Date(),
        metadata: {
          network,
          tradeInfo,
          blockNumber: receipt.blockNumber
        }
      });

      await trade.save();

      // Update trader statistics
      await this.updateTraderStats(trader, trade);

      // Emit event for notifications and copy trading
      this.emit('newTrade', {
        trader,
        trade,
        network
      });

      logger.info(`New trade detected: ${trader.name} ${trade.type} ${tokenSymbol} - $${trade.valueUSD.toFixed(2)}`);

    } catch (error) {
      logger.error('Error processing trade:', error);
    }
  }

  async updateTraderStats(trader, trade) {
    try {
      trader.statistics.totalTrades += 1;
      trader.lastTradeAt = trade.timestamp;
      
      // Calculate average trade size
      const avgSize = (trader.statistics.avgTradeSize * (trader.statistics.totalTrades - 1) + trade.valueUSD) / trader.statistics.totalTrades;
      trader.statistics.avgTradeSize = avgSize;

      await trader.save();
    } catch (error) {
      logger.error('Error updating trader stats:', error);
    }
  }

  async getTokenPrice(tokenAddress, symbol) {
    try {
      // Implement price fetching from CoinGecko, CoinMarketCap, or DEX
      // For now, return 0 - you should implement actual price fetching
      return 0;
    } catch (error) {
      logger.error(`Error getting price for ${symbol}:`, error);
      return 0;
    }
  }

  setupPeriodicCheck() {
    // Check for new traders every 5 minutes
    this.periodicCheckInterval = setInterval(async () => {
      try {
        const newTraders = await Trader.find({
          isActive: true,
          walletAddress: { $nin: Array.from(this.monitoredWallets) }
        });

        for (const trader of newTraders) {
          await this.startWalletMonitoring(trader);
        }

      } catch (error) {
        logger.error('Error in periodic trader check:', error);
      }
    }, 5 * 60 * 1000);
  }

  async addTrader(trader) {
    if (!this.isMonitoring) return;

    await this.startWalletMonitoring(trader);
    logger.info(`Added new trader to monitoring: ${trader.name}`);
  }

  async removeTrader(walletAddress) {
    // Stop monitoring specific wallet
    for (const network of ['ethereum', 'bsc']) {
      const key = `${walletAddress}_${network}`;
      if (this.intervals.has(key)) {
        clearInterval(this.intervals.get(key));
        this.intervals.delete(key);
      }
    }

    this.monitoredWallets.delete(walletAddress);
    logger.info(`Removed trader from monitoring: ${walletAddress}`);
  }

  getMonitoringStatus() {
    return {
      isMonitoring: this.isMonitoring,
      monitoredWallets: Array.from(this.monitoredWallets),
      activeIntervals: this.intervals.size
    };
  }
}

module.exports = new TradeMonitor();