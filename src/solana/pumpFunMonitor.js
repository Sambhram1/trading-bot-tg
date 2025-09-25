const solanaService = require('./solanaService');
const { Trade, Trader, Token } = require('../db/models/solana-models');
const winston = require('winston');
const EventEmitter = require('events');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class PumpFunMonitor extends EventEmitter {
  constructor() {
    super();
    this.isMonitoring = false;
    this.monitoredWallets = new Set();
    this.logSubscription = null;
    this.walletSubscriptions = new Map();
    this.lastProcessedSlot = 0;
  }

  async start() {
    if (this.isMonitoring) {
      logger.warn('Pump.fun monitor is already running');
      return;
    }

    try {
      // Get all active traders to monitor
      const traders = await Trader.find({ isActive: true });
      
      // Start monitoring Pump.fun program logs
      await this.startProgramMonitoring();
      
      // Start monitoring individual trader wallets
      for (const trader of traders) {
        await this.startWalletMonitoring(trader);
      }

      // Get current slot to avoid processing old transactions
      this.lastProcessedSlot = await solanaService.getCurrentSlot();

      this.isMonitoring = true;
      logger.info(`Started monitoring Pump.fun trades for ${traders.length} traders`);

    } catch (error) {
      logger.error('Failed to start Pump.fun monitor:', error);
      throw error;
    }
  }

  stop() {
    if (!this.isMonitoring) return;

    // Unsubscribe from program logs
    if (this.logSubscription) {
      this.logSubscription.unsubscribe();
      this.logSubscription = null;
    }

    // Unsubscribe from wallet monitoring
    for (const [wallet, subscription] of this.walletSubscriptions) {
      subscription.unsubscribe();
    }
    this.walletSubscriptions.clear();
    this.monitoredWallets.clear();

    this.isMonitoring = false;
    logger.info('Pump.fun monitor stopped');
  }

  async startProgramMonitoring() {
    try {
      // Subscribe to Pump.fun program logs
      this.logSubscription = solanaService.subscribeToProgram(
        process.env.PUMP_FUN_PROGRAM_ID,
        async (logs, context) => {
          await this.handleProgramLogs(logs, context);
        }
      );

      logger.info('Started monitoring Pump.fun program logs');
    } catch (error) {
      logger.error('Failed to start program monitoring:', error);
      throw error;
    }
  }

  async startWalletMonitoring(trader) {
    if (this.monitoredWallets.has(trader.walletAddress)) {
      return;
    }

    try {
      logger.info(`Starting wallet monitoring for trader: ${trader.name} (${trader.walletAddress})`);

      const subscription = await solanaService.monitorWallet(
        trader.walletAddress,
        async (data) => {
          await this.handleWalletChange(trader, data);
        }
      );

      this.walletSubscriptions.set(trader.walletAddress, subscription);
      this.monitoredWallets.add(trader.walletAddress);

      // Also check recent transactions for this wallet
      await this.checkRecentTransactions(trader);

    } catch (error) {
      logger.error(`Failed to monitor wallet ${trader.walletAddress}:`, error);
    }
  }

  async handleProgramLogs(logs, context) {
    try {
      // Filter logs for Pump.fun transactions
      if (!logs.signature) return;

      // Check if we've already processed this slot
      if (context.slot <= this.lastProcessedSlot) return;

      // Get full transaction details
      const transaction = await solanaService.getTransaction(logs.signature);
      if (!transaction) return;

      // Parse Pump.fun transaction
      const parsedTrade = await solanaService.parsePumpFunTransaction({
        signature: logs.signature,
        slot: context.slot,
        blockTime: transaction.blockTime,
        transaction
      });

      if (parsedTrade) {
        await this.processPumpFunTrade(parsedTrade, transaction);
      }

    } catch (error) {
      logger.error('Error handling program logs:', error);
    }
  }

  async handleWalletChange(trader, data) {
    try {
      // Check for new transactions involving this wallet
      const recentTxs = await solanaService.getWalletTransactions(trader.walletAddress, 5);
      
      for (const tx of recentTxs) {
        // Skip if we've already processed this slot
        if (tx.slot <= this.lastProcessedSlot) continue;

        // Check if this is a Pump.fun transaction
        if (solanaService.isPumpFunTransaction(tx)) {
          const parsedTrade = await solanaService.parsePumpFunTransaction(tx);
          if (parsedTrade) {
            await this.processPumpFunTrade(parsedTrade, tx.transaction, trader);
          }
        }
      }

    } catch (error) {
      logger.error(`Error handling wallet change for ${trader.walletAddress}:`, error);
    }
  }

  async checkRecentTransactions(trader) {
    try {
      const recentTxs = await solanaService.getWalletTransactions(trader.walletAddress, 20);
      
      for (const tx of recentTxs) {
        // Only process recent transactions (last 1000 slots ≈ 7 minutes)
        const currentSlot = await solanaService.getCurrentSlot();
        if (currentSlot - tx.slot > 1000) continue;

        if (solanaService.isPumpFunTransaction(tx)) {
          const parsedTrade = await solanaService.parsePumpFunTransaction(tx);
          if (parsedTrade) {
            await this.processPumpFunTrade(parsedTrade, tx.transaction, trader);
          }
        }
      }

    } catch (error) {
      logger.error(`Error checking recent transactions for ${trader.walletAddress}:`, error);
    }
  }

  async processPumpFunTrade(parsedTrade, transaction, knownTrader = null) {
    try {
      // Check if we already have this transaction
      const existingTrade = await Trade.findOne({ signature: parsedTrade.signature });
      if (existingTrade) return;

      // Extract trader address from transaction
      const traderAddress = this.extractTraderAddress(transaction);
      if (!traderAddress) return;

      // Find or identify trader
      let trader = knownTrader;
      if (!trader) {
        trader = await Trader.findOne({ walletAddress: traderAddress });
        if (!trader) {
          // This trader is not being followed, skip
          return;
        }
      }

      // Get token metadata
      let tokenInfo = null;
      if (parsedTrade.tokenMint) {
        tokenInfo = await this.getOrCreateTokenInfo(parsedTrade.tokenMint);
      }

      // Create trade record
      const trade = new Trade({
        signature: parsedTrade.signature,
        traderAddress: trader.walletAddress,
        traderId: trader._id,
        type: parsedTrade.type,
        tokenMint: parsedTrade.tokenMint,
        tokenSymbol: tokenInfo?.symbol || 'UNKNOWN',
        tokenName: tokenInfo?.name || 'Unknown Token',
        tokenImage: tokenInfo?.image || '',
        solAmount: parsedTrade.solAmount,
        tokenAmount: parsedTrade.tokenAmount || '0',
        isPumpFunToken: true,
        slot: parsedTrade.slot,
        blockTime: parsedTrade.blockTime,
        timestamp: new Date((parsedTrade.blockTime || Date.now() / 1000) * 1000),
        metadata: {
          logs: parsedTrade.logs,
          rawTransaction: transaction
        }
      });

      // Calculate price and market cap if possible
      if (parsedTrade.solAmount && parsedTrade.tokenAmount && parseFloat(parsedTrade.tokenAmount) > 0) {
        trade.pricePerToken = parsedTrade.solAmount / parseFloat(parsedTrade.tokenAmount);
      }

      await trade.save();

      // Update trader statistics
      await this.updateTraderStats(trader, trade);

      // Update token statistics
      if (tokenInfo) {
        await this.updateTokenStats(tokenInfo, trade);
      }

      // Update last processed slot
      this.lastProcessedSlot = Math.max(this.lastProcessedSlot, parsedTrade.slot);

      // Emit event for notifications and copy trading
      this.emit('newPumpFunTrade', {
        trader,
        trade: trade.toObject(),
        tokenInfo
      });

      logger.info(
        `New Pump.fun trade: ${trader.name} ${trade.type.toUpperCase()} ` +
        `${trade.tokenSymbol} for ${trade.solAmount.toFixed(4)} SOL`
      );

    } catch (error) {
      logger.error('Error processing Pump.fun trade:', error);
    }
  }

  extractTraderAddress(transaction) {
    try {
      // Get the first account key that's not a program
      const accountKeys = transaction.message?.accountKeys || [];
      
      for (const key of accountKeys) {
        if (!key.executable && key.pubkey) {
          return key.pubkey.toString();
        }
      }

      // Fallback: try to get from account keys array
      if (Array.isArray(accountKeys) && accountKeys.length > 0) {
        return accountKeys[0].toString();
      }

      return null;
    } catch (error) {
      logger.error('Error extracting trader address:', error);
      return null;
    }
  }

  async getOrCreateTokenInfo(mintAddress) {
    try {
      // Check if we already have this token
      let token = await Token.findOne({ mint: mintAddress });
      
      if (!token) {
        // Get metadata from chain
        const metadata = await solanaService.getTokenMetadata(mintAddress);
        
        if (metadata) {
          token = new Token({
            mint: mintAddress,
            symbol: metadata.symbol || 'UNKNOWN',
            name: metadata.name || 'Unknown Token',
            description: metadata.description || '',
            image: metadata.image || '',
            website: metadata.website || '',
            twitter: metadata.twitter || '',
            telegram: metadata.telegram || '',
            metadataUri: metadata.uri || '',
            totalSupply: metadata.supply || '0',
            verified: false
          });
          
          await token.save();
          logger.info(`Created new token record: ${token.symbol} (${mintAddress})`);
        }
      }

      return token;
    } catch (error) {
      logger.error(`Error getting token info for ${mintAddress}:`, error);
      return null;
    }
  }

  async updateTraderStats(trader, trade) {
    try {
      trader.statistics.totalTrades += 1;
      trader.statistics.pumpFunTrades += 1;
      trader.statistics.totalVolumeSOL += trade.solAmount;
      trader.lastTradeAt = trade.timestamp;
      trader.lastPumpFunTradeAt = trade.timestamp;

      // Update average trade size
      const avgTrade = (trader.statistics.avgTradeSOL * (trader.statistics.totalTrades - 1) + trade.solAmount) / trader.statistics.totalTrades;
      trader.statistics.avgTradeSOL = avgTrade;

      await trader.save();
    } catch (error) {
      logger.error('Error updating trader stats:', error);
    }
  }

  async updateTokenStats(token, trade) {
    try {
      token.tradingStats.totalTrades += 1;
      token.tradingStats.totalVolumeSOL += trade.solAmount;
      token.tradingStats.lastTradeAt = trade.timestamp;
      token.lastUpdated = new Date();

      // Update current price if available
      if (trade.pricePerToken) {
        token.currentPrice = trade.pricePerToken;
      }

      await token.save();
    } catch (error) {
      logger.error('Error updating token stats:', error);
    }
  }

  async addTrader(trader) {
    if (!this.isMonitoring) return;

    await this.startWalletMonitoring(trader);
    logger.info(`Added new trader to Pump.fun monitoring: ${trader.name}`);
  }

  async removeTrader(walletAddress) {
    const subscription = this.walletSubscriptions.get(walletAddress);
    if (subscription) {
      subscription.unsubscribe();
      this.walletSubscriptions.delete(walletAddress);
    }

    this.monitoredWallets.delete(walletAddress);
    logger.info(`Removed trader from Pump.fun monitoring: ${walletAddress}`);
  }

  getMonitoringStatus() {
    return {
      isMonitoring: this.isMonitoring,
      monitoredWallets: Array.from(this.monitoredWallets),
      lastProcessedSlot: this.lastProcessedSlot,
      subscriptions: this.walletSubscriptions.size
    };
  }

  // Get recent Pump.fun trades
  async getRecentTrades(limit = 50) {
    try {
      const trades = await Trade.find({ isPumpFunToken: true })
        .populate('traderId', 'name walletAddress')
        .sort({ timestamp: -1 })
        .limit(limit);

      return trades;
    } catch (error) {
      logger.error('Error getting recent trades:', error);
      return [];
    }
  }

  // Get top Pump.fun tokens by volume
  async getTopTokensByVolume(limit = 20) {
    try {
      const tokens = await Token.find({})
        .sort({ 'tradingStats.totalVolumeSOL': -1 })
        .limit(limit);

      return tokens;
    } catch (error) {
      logger.error('Error getting top tokens:', error);
      return [];
    }
  }

  // Search for tokens by symbol or name
  async searchTokens(query, limit = 10) {
    try {
      const tokens = await Token.find({
        $or: [
          { symbol: new RegExp(query, 'i') },
          { name: new RegExp(query, 'i') }
        ]
      }).limit(limit);

      return tokens;
    } catch (error) {
      logger.error('Error searching tokens:', error);
      return [];
    }
  }

  // Get trader's recent Pump.fun trades
  async getTraderPumpFunTrades(traderId, limit = 20) {
    try {
      const trades = await Trade.find({
        traderId,
        isPumpFunToken: true
      })
        .sort({ timestamp: -1 })
        .limit(limit);

      return trades;
    } catch (error) {
      logger.error('Error getting trader Pump.fun trades:', error);
      return [];
    }
  }
}

module.exports = new PumpFunMonitor();