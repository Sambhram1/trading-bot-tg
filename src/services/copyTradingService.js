const { User, CopyTrade, Trader } = require('../db/models');
const web3Service = require('../web3/web3Service');
const tradeMonitor = require('../web3/tradeMonitor');
const tweetMonitor = require('../twitter/tweetMonitor');
const subscriptionManager = require('./subscriptionManager');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class CopyTradingService {
  constructor() {
    this.bot = null; // Will be set by main app
    this.isInitialized = false;
  }

  initialize(botInstance) {
    this.bot = botInstance;
    
    // Listen for new trades
    tradeMonitor.on('newTrade', this.handleNewTrade.bind(this));
    
    // Listen for new tweets  
    tweetMonitor.on('newTweet', this.handleNewTweet.bind(this));
    tweetMonitor.on('sendNotifications', this.sendNotifications.bind(this));

    this.isInitialized = true;
    logger.info('Copy trading service initialized');
  }

  async handleNewTrade(data) {
    try {
      const { trader, trade, network } = data;
      
      // Get users following this trader
      const followers = await User.find({
        'followedTraders.traderId': trader._id,
        'followedTraders.notifications.trades': true,
        'alertSettings.trades': true
      });

      if (followers.length === 0) return;

      // Send trade notifications
      await this.sendTradeNotifications(followers, trader, trade);

      // Process copy trades for premium users
      const premiumFollowers = followers.filter(user => 
        user.subscriptionTier === 'premium' && 
        user.copyTradingSettings.enabled
      );

      for (const user of premiumFollowers) {
        await this.processCopyTrade(user, trader, trade, network);
      }

      logger.info(`Processed trade notification for ${followers.length} users, ${premiumFollowers.length} copy trades`);

    } catch (error) {
      logger.error('Error handling new trade:', error);
    }
  }

  async handleNewTweet(data) {
    try {
      const { trader, tweet, tweetData } = data;
      
      // Get users following this trader with tweet alerts
      const followers = await User.find({
        'followedTraders.traderId': trader._id,
        'followedTraders.notifications.tweets': true,
        'alertSettings.tweets': true,
        subscriptionTier: 'premium' // Only premium users get tweet alerts
      });

      if (followers.length === 0) return;

      await this.sendTweetNotifications(followers, trader, tweet, tweetData);

      logger.info(`Sent tweet notifications to ${followers.length} premium users`);

    } catch (error) {
      logger.error('Error handling new tweet:', error);
    }
  }

  async sendTradeNotifications(users, trader, trade) {
    try {
      const tokenSymbol = trade.tokenSymbol || 'UNKNOWN';
      const tradeType = trade.type.toUpperCase();
      const valueUSD = trade.valueUSD || 0;
      const tradeEmoji = trade.type === 'buy' ? '🟢' : '🔴';

      const message = `
${tradeEmoji} *Trade Alert!*

👤 *Trader:* ${trader.name}
📈 *Action:* ${tradeType} ${tokenSymbol}
💰 *Value:* $${valueUSD.toFixed(2)}
⛽ *Gas:* ${(parseFloat(trade.gasUsed) / 1000).toFixed(1)}k

🔗 [View on Etherscan](https://etherscan.io/tx/${trade.txHash})

${trade.type === 'buy' ? '📊 Consider following this trade!' : '💡 Position update detected'}
      `;

      // Send to all followers
      for (const user of users) {
        try {
          if (this.bot && this.bot.telegram) {
            await this.bot.telegram.sendMessage(user.telegramId, message, {
              parse_mode: 'Markdown',
              disable_web_page_preview: true
            });
          }
        } catch (error) {
          logger.error(`Failed to send trade notification to user ${user.telegramId}:`, error);
        }

        // Small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 100));
      }

    } catch (error) {
      logger.error('Error sending trade notifications:', error);
    }
  }

  async sendTweetNotifications(users, trader, tweet, tweetData) {
    try {
      const twitterService = require('../twitter/twitterService');
      const message = twitterService.formatTweetForNotification(tweetData, {
        username: trader.twitterHandle
      });

      // Send to all premium followers
      for (const user of users) {
        try {
          if (this.bot && this.bot.telegram) {
            await this.bot.telegram.sendMessage(user.telegramId, message, {
              parse_mode: 'Markdown',
              disable_web_page_preview: true
            });
          }
        } catch (error) {
          logger.error(`Failed to send tweet notification to user ${user.telegramId}:`, error);
        }

        // Small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 150));
      }

    } catch (error) {
      logger.error('Error sending tweet notifications:', error);
    }
  }

  async processCopyTrade(user, trader, originalTrade, network) {
    try {
      // Check if user has wallet connected
      if (!user.isWalletConnected || !user.privateKey) {
        logger.warn(`User ${user.telegramId} has no wallet connected for copy trading`);
        return;
      }

      const settings = user.copyTradingSettings;
      
      // Validate trade amount
      const tradeValueETH = originalTrade.valueUSD / 2000; // Rough ETH price estimate
      
      if (tradeValueETH > settings.maxInvestmentPerTrade) {
        logger.info(`Trade too large for user ${user.telegramId}: ${tradeValueETH} > ${settings.maxInvestmentPerTrade}`);
        return;
      }

      // Calculate copy amount based on portfolio percentage
      const userBalance = await web3Service.getETHBalance(user.walletAddress, network);
      const balanceETH = parseFloat(userBalance.formatted);
      const copyAmount = (balanceETH * settings.portfolioPercentage / 100).toString();

      if (parseFloat(copyAmount) < 0.001) { // Minimum 0.001 ETH
        logger.warn(`Copy amount too small for user ${user.telegramId}: ${copyAmount}`);
        return;
      }

      // Create copy trade record
      const copyTrade = new CopyTrade({
        userId: user._id,
        originalTradeId: originalTrade._id,
        traderId: trader._id,
        status: 'pending',
        type: originalTrade.type,
        tokenAddress: originalTrade.tokenAddress,
        amount: copyAmount,
        priceUSD: originalTrade.priceUSD,
        valueUSD: parseFloat(copyAmount) * 2000 // Rough estimate
      });

      await copyTrade.save();

      // Execute the trade
      await this.executeCopyTrade(user, copyTrade, originalTrade, network);

    } catch (error) {
      logger.error('Error processing copy trade:', error);
    }
  }

  async executeCopyTrade(user, copyTrade, originalTrade, network) {
    try {
      // This is a simplified example - real implementation would be more complex
      const routerAddress = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D'; // Uniswap V2
      const wethAddress = process.env.WETH_ADDRESS;
      
      const swapParams = {
        privateKey: user.privateKey, // Should be decrypted
        tokenIn: wethAddress,
        tokenOut: originalTrade.tokenAddress,
        amountIn: ethers.parseEther(copyTrade.amount),
        minAmountOut: 0, // Would calculate based on slippage
        network,
        routerAddress,
        slippage: user.copyTradingSettings.slippageTolerance
      };

      const result = await web3Service.executeSwap(swapParams);

      if (result.success) {
        copyTrade.status = 'success';
        copyTrade.txHash = result.txHash;
        copyTrade.gasUsed = result.gasUsed;
        copyTrade.executedAt = new Date();

        // Update user statistics
        user.statistics.totalTrades += 1;
        // Calculate P&L when position is closed
        
        await Promise.all([copyTrade.save(), user.save()]);

        // Notify user of successful copy trade
        await this.notifySuccessfulCopyTrade(user, copyTrade, result);

        logger.info(`Copy trade executed successfully for user ${user.telegramId}: ${result.txHash}`);

      } else {
        copyTrade.status = 'failed';
        copyTrade.errorMessage = result.error;
        await copyTrade.save();

        // Notify user of failed copy trade
        await this.notifyFailedCopyTrade(user, copyTrade, result.error);

        logger.error(`Copy trade failed for user ${user.telegramId}: ${result.error}`);
      }

    } catch (error) {
      logger.error('Error executing copy trade:', error);
      
      copyTrade.status = 'failed';
      copyTrade.errorMessage = error.message;
      await copyTrade.save();
    }
  }

  async notifySuccessfulCopyTrade(user, copyTrade, result) {
    try {
      const message = `
✅ *Copy Trade Executed!*

🔄 *Action:* ${copyTrade.type.toUpperCase()}
💰 *Amount:* ${copyTrade.amount} ETH
💎 *Token:* ${copyTrade.tokenAddress.slice(0, 6)}...${copyTrade.tokenAddress.slice(-4)}
⛽ *Gas Used:* ${(parseInt(result.gasUsed) / 1000).toFixed(1)}k

🔗 [View Transaction](https://etherscan.io/tx/${result.txHash})

🎯 This trade copied a successful trader's move!
      `;

      if (this.bot && this.bot.telegram) {
        await this.bot.telegram.sendMessage(user.telegramId, message, {
          parse_mode: 'Markdown',
          disable_web_page_preview: true
        });
      }

    } catch (error) {
      logger.error('Error notifying successful copy trade:', error);
    }
  }

  async notifyFailedCopyTrade(user, copyTrade, errorMessage) {
    try {
      const message = `
❌ *Copy Trade Failed*

🔄 *Action:* ${copyTrade.type.toUpperCase()}
💰 *Amount:* ${copyTrade.amount} ETH
❗ *Reason:* ${errorMessage}

💡 *Possible reasons:*
• Insufficient balance
• High slippage
• Network congestion

Your funds are safe. Try adjusting your copy trading settings.
      `;

      if (this.bot && this.bot.telegram) {
        await this.bot.telegram.sendMessage(user.telegramId, message, {
          parse_mode: 'Markdown'
        });
      }

    } catch (error) {
      logger.error('Error notifying failed copy trade:', error);
    }
  }

  async sendNotifications(data) {
    try {
      const { users, message, type } = data;

      for (const user of users) {
        try {
          if (this.bot && this.bot.telegram) {
            await this.bot.telegram.sendMessage(user.telegramId, message, {
              parse_mode: 'Markdown',
              disable_web_page_preview: true
            });
          }
        } catch (error) {
          logger.error(`Failed to send ${type} notification to user ${user.telegramId}:`, error);
        }

        // Rate limiting delay
        await new Promise(resolve => setTimeout(resolve, 100));
      }

      logger.info(`Sent ${type} notifications to ${users.length} users`);

    } catch (error) {
      logger.error('Error sending notifications:', error);
    }
  }

  async executePanicStop(user) {
    try {
      // Disable copy trading
      user.copyTradingSettings.enabled = false;
      await user.save();

      // Get all active positions (this would need more complex implementation)
      // For now, just log the action
      logger.info(`Panic stop executed for user ${user.telegramId}`);

      const message = `
🚨 *EMERGENCY STOP EXECUTED*

✅ Copy trading disabled
✅ All new trades stopped

⚠️ Existing positions remain open
Use your wallet to manage positions manually

🔧 Re-enable copy trading with /settings when ready
      `;

      if (this.bot && this.bot.telegram) {
        await this.bot.telegram.sendMessage(user.telegramId, message, {
          parse_mode: 'Markdown'
        });
      }

    } catch (error) {
      logger.error('Error executing panic stop:', error);
    }
  }

  async getCopyTradeStats(userId) {
    try {
      const stats = await CopyTrade.aggregate([
        { $match: { userId: userId } },
        {
          $group: {
            _id: null,
            totalTrades: { $sum: 1 },
            successfulTrades: {
              $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] }
            },
            totalValue: { $sum: '$valueUSD' },
            avgValue: { $avg: '$valueUSD' }
          }
        }
      ]);

      if (stats.length === 0) {
        return {
          totalTrades: 0,
          successfulTrades: 0,
          winRate: 0,
          totalValue: 0,
          avgValue: 0
        };
      }

      const stat = stats[0];
      return {
        totalTrades: stat.totalTrades,
        successfulTrades: stat.successfulTrades,
        winRate: stat.totalTrades > 0 ? (stat.successfulTrades / stat.totalTrades * 100).toFixed(2) : 0,
        totalValue: stat.totalValue || 0,
        avgValue: stat.avgValue || 0
      };

    } catch (error) {
      logger.error('Error getting copy trade stats:', error);
      return {
        totalTrades: 0,
        successfulTrades: 0,
        winRate: 0,
        totalValue: 0,
        avgValue: 0
      };
    }
  }
}

module.exports = new CopyTradingService();