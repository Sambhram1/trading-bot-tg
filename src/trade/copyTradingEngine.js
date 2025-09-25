const jupiterService = require('./jupiterService');
const pumpFunMonitor = require('../solana/pumpFunMonitor');
const solanaService = require('../solana/solanaService');
const { User, CopyTrade, Trade } = require('../db/models/solana-models');
const winston = require('winston');
const EventEmitter = require('events');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class CopyTradingEngine extends EventEmitter {
  constructor() {
    super();
    this.isActive = false;
    this.activeUsers = new Map(); // userId -> user data
    this.tradeQueue = [];
    this.processing = false;
  }

  async start() {
    if (this.isActive) return;

    try {
      // Initialize Jupiter service
      await jupiterService.initialize();

      // Load active copy traders
      await this.loadActiveUsers();

      // Listen for new Pump.fun trades
      pumpFunMonitor.on('newPumpFunTrade', this.handleNewTrade.bind(this));

      this.isActive = true;
      logger.info('Copy trading engine started');

    } catch (error) {
      logger.error('Failed to start copy trading engine:', error);
      throw error;
    }
  }

  stop() {
    if (!this.isActive) return;

    // Remove event listeners
    pumpFunMonitor.removeAllListeners('newPumpFunTrade');

    // Clear active users
    this.activeUsers.clear();

    this.isActive = false;
    logger.info('Copy trading engine stopped');
  }

  async loadActiveUsers() {
    try {
      const users = await User.find({
        isActive: true,
        'copyTrading.enabled': true
      }).populate('copyTrading.followedTraders');

      for (const user of users) {
        this.activeUsers.set(user.telegramId.toString(), user);
      }

      logger.info(`Loaded ${users.length} active copy traders`);
    } catch (error) {
      logger.error('Error loading active users:', error);
    }
  }

  async handleNewTrade(tradeData) {
    try {
      const { trader, trade, tokenInfo } = tradeData;

      // Find users following this trader
      const followers = await this.getUsersFollowingTrader(trader._id);

      if (followers.length === 0) return;

      logger.info(
        `Processing new trade for ${followers.length} followers: ` +
        `${trader.name} ${trade.type} ${trade.tokenSymbol}`
      );

      // Queue copy trades for each follower
      for (const follower of followers) {
        const copyTradeData = {
          followerId: follower._id,
          followerTelegramId: follower.telegramId,
          originalTrade: trade,
          trader,
          tokenInfo,
          timestamp: new Date()
        };

        this.tradeQueue.push(copyTradeData);
      }

      // Process the queue if not already processing
      if (!this.processing) {
        this.processTradeQueue();
      }

    } catch (error) {
      logger.error('Error handling new trade:', error);
    }
  }

  async getUsersFollowingTrader(traderId) {
    try {
      const users = await User.find({
        isActive: true,
        'copyTrading.enabled': true,
        'copyTrading.followedTraders': traderId
      });

      return users.filter(user => {
        // Additional filtering based on user settings
        const settings = user.copyTrading;
        
        // Check if user has sufficient balance
        if (user.balance.sol < settings.minSOLBalance) return false;

        // Check if within trading hours (if set)
        if (settings.tradingHours && !this.isWithinTradingHours(settings.tradingHours)) {
          return false;
        }

        return true;
      });

    } catch (error) {
      logger.error('Error getting users following trader:', error);
      return [];
    }
  }

  async processTradeQueue() {
    if (this.processing) return;
    this.processing = true;

    try {
      while (this.tradeQueue.length > 0) {
        const copyTradeData = this.tradeQueue.shift();
        await this.executeCopyTrade(copyTradeData);
        
        // Small delay between trades to avoid overwhelming the network
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    } catch (error) {
      logger.error('Error processing trade queue:', error);
    } finally {
      this.processing = false;
    }
  }

  async executeCopyTrade(copyTradeData) {
    const { followerId, followerTelegramId, originalTrade, trader, tokenInfo } = copyTradeData;
    
    try {
      // Get follower data
      const follower = await User.findById(followerId);
      if (!follower || !follower.isActive || !follower.copyTrading.enabled) {
        return;
      }

      // Check if we should copy this trade
      const shouldCopy = await this.shouldCopyTrade(follower, originalTrade, trader);
      if (!shouldCopy.copy) {
        logger.info(`Skipping copy trade for user ${followerTelegramId}: ${shouldCopy.reason}`);
        return;
      }

      // Calculate copy amount
      const copyAmount = this.calculateCopyAmount(follower, originalTrade);
      if (copyAmount <= 0) {
        logger.info(`Copy amount too small for user ${followerTelegramId}`);
        return;
      }

      // Get user's wallet
      const userWallet = await solanaService.getUserWallet(follower.walletAddress, follower.walletPrivateKey);
      if (!userWallet) {
        throw new Error('Failed to get user wallet');
      }

      // Validate the trade
      const validation = await this.validateCopyTrade(follower, originalTrade, copyAmount, userWallet);
      if (!validation.valid) {
        throw new Error(validation.error);
      }

      // Create copy trade record
      const copyTrade = new CopyTrade({
        userId: followerId,
        userTelegramId: followerTelegramId,
        originalTradeId: originalTrade._id,
        originalSignature: originalTrade.signature,
        traderAddress: trader.walletAddress,
        traderId: trader._id,
        type: originalTrade.type,
        tokenMint: originalTrade.tokenMint,
        tokenSymbol: originalTrade.tokenSymbol,
        tokenName: originalTrade.tokenName,
        copyAmountSOL: copyAmount,
        status: 'pending',
        timestamp: new Date()
      });

      await copyTrade.save();

      // Execute the trade via Jupiter
      const tradeResult = await jupiterService.executeCopyTrade(
        userWallet,
        originalTrade,
        copyAmount,
        {
          maxSlippageBps: follower.copyTrading.maxSlippageBps || 100,
          priorityFeeMultiplier: 1.2
        }
      );

      // Update copy trade record
      copyTrade.status = 'completed';
      copyTrade.signature = tradeResult.signature;
      copyTrade.executedAmountSOL = copyAmount;
      copyTrade.receivedTokenAmount = tradeResult.quote?.outputAmount || '0';
      copyTrade.pricePerToken = originalTrade.pricePerToken;
      copyTrade.completedAt = new Date();
      copyTrade.metadata = {
        jupiterQuote: tradeResult.quote,
        gasUsed: tradeResult.confirmation?.value?.gasUsed || 0
      };

      await copyTrade.save();

      // Update user balance and statistics
      await this.updateUserAfterTrade(follower, copyTrade, tradeResult);

      // Emit success event
      this.emit('copyTradeCompleted', {
        copyTrade: copyTrade.toObject(),
        user: follower,
        originalTrade,
        tradeResult
      });

      logger.info(
        `Copy trade completed: User ${followerTelegramId} ${originalTrade.type} ` +
        `${originalTrade.tokenSymbol} for ${copyAmount} SOL - ${tradeResult.signature}`
      );

    } catch (error) {
      logger.error(`Copy trade failed for user ${followerTelegramId}:`, error);

      // Update copy trade record with failure
      try {
        await CopyTrade.findOneAndUpdate(
          {
            userId: followerId,
            originalTradeId: originalTrade._id,
            status: 'pending'
          },
          {
            status: 'failed',
            errorMessage: error.message,
            completedAt: new Date()
          }
        );
      } catch (updateError) {
        logger.error('Error updating failed copy trade:', updateError);
      }

      // Emit failure event
      this.emit('copyTradeFailed', {
        followerId,
        followerTelegramId,
        originalTrade,
        error: error.message
      });
    }
  }

  async shouldCopyTrade(follower, originalTrade, trader) {
    try {
      const settings = follower.copyTrading;

      // Check if trader is still being followed
      const isFollowing = settings.followedTraders.some(
        followedId => followedId.toString() === trader._id.toString()
      );
      if (!isFollowing) {
        return { copy: false, reason: 'No longer following trader' };
      }

      // Check minimum trade size
      if (originalTrade.solAmount < settings.minTradeSOL) {
        return { copy: false, reason: 'Trade below minimum size' };
      }

      // Check maximum trade size
      if (originalTrade.solAmount > settings.maxTradeSOL) {
        return { copy: false, reason: 'Trade above maximum size' };
      }

      // Check token filters if any
      if (settings.tokenFilters && settings.tokenFilters.length > 0) {
        const tokenAllowed = settings.tokenFilters.some(filter => {
          if (filter.type === 'symbol') {
            return originalTrade.tokenSymbol.toLowerCase().includes(filter.value.toLowerCase());
          }
          if (filter.type === 'mint') {
            return originalTrade.tokenMint === filter.value;
          }
          return false;
        });

        if (!tokenAllowed) {
          return { copy: false, reason: 'Token not in allowed list' };
        }
      }

      // Check daily trade limit
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const todayTrades = await CopyTrade.countDocuments({
        userId: follower._id,
        status: 'completed',
        timestamp: { $gte: today }
      });

      if (todayTrades >= settings.maxDailyTrades) {
        return { copy: false, reason: 'Daily trade limit reached' };
      }

      // Check available balance
      const requiredBalance = this.calculateCopyAmount(follower, originalTrade);
      if (follower.balance.sol < requiredBalance + 0.01) { // Keep 0.01 SOL for fees
        return { copy: false, reason: 'Insufficient SOL balance' };
      }

      return { copy: true, reason: 'All checks passed' };

    } catch (error) {
      logger.error('Error checking if should copy trade:', error);
      return { copy: false, reason: 'Error in validation' };
    }
  }

  calculateCopyAmount(follower, originalTrade) {
    const settings = follower.copyTrading;
    let copyAmount = 0;

    if (settings.copyMode === 'fixed') {
      copyAmount = settings.fixedAmountSOL;
    } else if (settings.copyMode === 'percentage') {
      copyAmount = originalTrade.solAmount * (settings.copyPercentage / 100);
    } else if (settings.copyMode === 'ratio') {
      copyAmount = Math.min(
        originalTrade.solAmount * settings.copyRatio,
        follower.balance.sol * 0.9 // Max 90% of balance
      );
    }

    // Apply limits
    copyAmount = Math.max(copyAmount, settings.minTradeSOL || 0.01);
    copyAmount = Math.min(copyAmount, settings.maxTradeSOL || 10);
    copyAmount = Math.min(copyAmount, follower.balance.sol - 0.01); // Keep fees

    return Math.max(0, copyAmount);
  }

  async validateCopyTrade(follower, originalTrade, copyAmount, userWallet) {
    try {
      let inputMint, outputMint, amount;

      if (originalTrade.type === 'buy') {
        inputMint = 'So11111111111111111111111111111111111111112'; // SOL
        outputMint = originalTrade.tokenMint;
        amount = Math.floor(copyAmount * 1e9); // Convert to lamports
      } else {
        inputMint = originalTrade.tokenMint;
        outputMint = 'So11111111111111111111111111111111111111112'; // SOL
        
        // For sell, calculate amount based on available tokens
        const tokenBalance = await solanaService.getTokenBalance(
          userWallet.publicKey.toString(),
          originalTrade.tokenMint
        );
        
        if (tokenBalance === 0) {
          return { valid: false, error: `No ${originalTrade.tokenSymbol} tokens to sell` };
        }
        
        // Use copyAmount as percentage for sells
        amount = Math.floor(tokenBalance * (copyAmount / 100));
      }

      // Validate the trade with Jupiter
      const validation = await jupiterService.validateTrade(
        inputMint,
        outputMint,
        amount,
        userWallet
      );

      return validation;

    } catch (error) {
      logger.error('Error validating copy trade:', error);
      return { valid: false, error: error.message };
    }
  }

  async updateUserAfterTrade(follower, copyTrade, tradeResult) {
    try {
      // Update user balance
      if (copyTrade.type === 'buy') {
        follower.balance.sol -= copyTrade.executedAmountSOL;
      } else {
        // For sells, add received SOL
        const receivedSOL = parseFloat(tradeResult.quote?.outputAmount || '0') / 1e9;
        follower.balance.sol += receivedSOL;
      }

      // Update statistics
      follower.copyTrading.statistics.totalTrades += 1;
      follower.copyTrading.statistics.totalVolumeSOL += copyTrade.executedAmountSOL;
      follower.copyTrading.statistics.lastTradeAt = new Date();

      // Calculate new average trade size
      const stats = follower.copyTrading.statistics;
      stats.avgTradeSOL = (stats.avgTradeSOL * (stats.totalTrades - 1) + copyTrade.executedAmountSOL) / stats.totalTrades;

      await follower.save();

    } catch (error) {
      logger.error('Error updating user after trade:', error);
    }
  }

  isWithinTradingHours(tradingHours) {
    if (!tradingHours.enabled) return true;

    const now = new Date();
    const currentHour = now.getUTCHours();
    
    const startHour = tradingHours.start || 0;
    const endHour = tradingHours.end || 23;

    if (startHour <= endHour) {
      return currentHour >= startHour && currentHour <= endHour;
    } else {
      // Overnight hours (e.g., 22:00 to 06:00)
      return currentHour >= startHour || currentHour <= endHour;
    }
  }

  // Get copy trading statistics for a user
  async getUserCopyStats(userId, days = 30) {
    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      const copyTrades = await CopyTrade.find({
        userId,
        timestamp: { $gte: startDate },
        status: 'completed'
      });

      const stats = {
        totalTrades: copyTrades.length,
        totalVolume: copyTrades.reduce((sum, trade) => sum + trade.executedAmountSOL, 0),
        successfulTrades: copyTrades.filter(t => t.status === 'completed').length,
        failedTrades: copyTrades.filter(t => t.status === 'failed').length,
        avgTradeSize: 0,
        tradingDays: days
      };

      if (stats.totalTrades > 0) {
        stats.avgTradeSize = stats.totalVolume / stats.totalTrades;
        stats.successRate = (stats.successfulTrades / stats.totalTrades) * 100;
      }

      return stats;

    } catch (error) {
      logger.error('Error getting user copy stats:', error);
      return null;
    }
  }

  // Emergency stop for a user
  async emergencyStopUser(userId) {
    try {
      await User.findByIdAndUpdate(userId, {
        'copyTrading.enabled': false
      });

      // Remove from active users
      const user = await User.findById(userId);
      if (user) {
        this.activeUsers.delete(user.telegramId.toString());
        logger.info(`Emergency stop activated for user ${user.telegramId}`);
      }

      return true;
    } catch (error) {
      logger.error('Error in emergency stop:', error);
      return false;
    }
  }

  getStatus() {
    return {
      isActive: this.isActive,
      activeUsers: this.activeUsers.size,
      queueLength: this.tradeQueue.length,
      processing: this.processing,
      jupiterStatus: jupiterService.getStatus(),
      monitoringStatus: pumpFunMonitor.getMonitoringStatus()
    };
  }
}

module.exports = new CopyTradingEngine();