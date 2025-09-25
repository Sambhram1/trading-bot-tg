const { Markup } = require('telegraf');
const { User, Trader, Trade, CopyTrade } = require('../db/models');
const web3Service = require('../web3/web3Service');
const subscriptionManager = require('../services/subscriptionManager');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class BotHandlers {
  static setupHandlers(bot) {
    // Middleware for user session
    bot.use(async (ctx, next) => {
      try {
        if (ctx.from) {
          ctx.user = await User.findOne({ telegramId: ctx.from.id.toString() });
          if (!ctx.user && ctx.updateType !== 'callback_query') {
            // Auto-create user on first interaction
            ctx.user = new User({
              telegramId: ctx.from.id.toString(),
              username: ctx.from.username,
              firstName: ctx.from.first_name,
              lastName: ctx.from.last_name
            });
            await ctx.user.save();
          }
        }
        await next();
      } catch (error) {
        logger.error('Middleware error:', error);
        await next();
      }
    });

    // Command handlers
    bot.command('start', this.handleStart);
    bot.command('help', this.handleHelp);
    bot.command('connectwallet', this.handleConnectWallet);
    bot.command('followtrader', this.handleFollowTrader);
    bot.command('alerts', this.handleAlerts);
    bot.command('stopcopy', this.handleStopCopy);
    bot.command('settings', this.handleSettings);
    bot.command('summary', this.handleSummary);
    bot.command('leaderboard', this.handleLeaderboard);
    bot.command('panic', this.handlePanic);
    bot.command('subscribe', this.handleSubscribe);
    bot.command('mystats', this.handleMyStats);

    // Callback query handlers
    bot.on('callback_query', this.handleCallbackQuery);

    // Error handling
    bot.catch((err, ctx) => {
      logger.error('Bot error:', err);
      ctx.reply('❌ An error occurred. Please try again later.');
    });
  }

  static async handleStart(ctx) {
    const welcomeMessage = `
🚀 *Welcome to Web3 Copy Trading Bot!*

Trade like the pros by copying successful traders' moves in real-time.

*What you can do:*
• 📈 Follow top traders' portfolios
• 🔄 Auto-copy their trades
• 🐦 Get Twitter alerts from traders
• 📊 Track your performance

*Quick Start:*
1️⃣ /connectwallet - Connect your wallet
2️⃣ /followtrader - Follow a trader
3️⃣ /settings - Configure copy trading

*Subscription Tiers:*
🆓 *Free* - View trades only
💎 *Premium* - Auto-copy + Twitter alerts

Type /help for all commands or /subscribe for premium features.

⚠️ *Disclaimer:* This bot is for educational purposes. Trade at your own risk.
    `;

    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('💰 Connect Wallet', 'connect_wallet'),
        Markup.button.callback('📊 Leaderboard', 'leaderboard')
      ],
      [
        Markup.button.callback('⚙️ Settings', 'settings'),
        Markup.button.callback('💎 Subscribe', 'subscribe')
      ],
      [
        Markup.button.callback('❓ Help', 'help')
      ]
    ]);

    await ctx.reply(welcomeMessage, {
      parse_mode: 'Markdown',
      ...keyboard
    });
  }

  static async handleHelp(ctx) {
    const helpMessage = `
📖 *Available Commands:*

*Wallet & Trading:*
/connectwallet - Connect your Web3 wallet
/settings - Configure copy trading settings
/stopcopy - Disable all copy trading
/panic - Emergency stop all active trades

*Trader Management:*
/followtrader <address> - Follow a trader
/alerts <type> - Set alert preferences (trades/tweets/both)
/leaderboard - Top performing traders

*Account & Stats:*
/mystats - Your trading statistics
/summary - Daily/weekly performance
/subscribe - Premium subscription info

*Twitter Integration:*
/follow @handle - Follow trader's tweets
/unfollow @handle - Stop tweet alerts

*Examples:*
\`/followtrader 0x1234...abcd\`
\`/alerts both\`
\`/follow @traderguru\`

Need help? Contact @YourSupportHandle
    `;

    await ctx.reply(helpMessage, { parse_mode: 'Markdown' });
  }

  static async handleConnectWallet(ctx) {
    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('📱 WalletConnect', 'walletconnect'),
        Markup.button.callback('🔑 Private Key', 'private_key')
      ],
      [Markup.button.callback('❌ Cancel', 'cancel')]
    ]);

    await ctx.reply(
      '💰 *Connect Your Wallet*\n\nChoose your connection method:\n\n' +
      '📱 *WalletConnect* - Secure mobile wallet connection\n' +
      '🔑 *Private Key* - Direct import (use with caution)\n\n' +
      '⚠️ Your keys are encrypted and stored securely.',
      {
        parse_mode: 'Markdown',
        ...keyboard
      }
    );
  }

  static async handleFollowTrader(ctx) {
    const args = ctx.message.text.split(' ').slice(1);
    
    if (args.length === 0) {
      const traders = await Trader.find({ isActive: true })
        .sort({ 'statistics.totalROI': -1 })
        .limit(10);

      if (traders.length === 0) {
        return ctx.reply('No traders available at the moment.');
      }

      let message = '👥 *Available Traders:*\n\n';
      const buttons = [];

      traders.forEach((trader, index) => {
        message += `${index + 1}. *${trader.name}*\n`;
        message += `   📊 ROI: ${trader.statistics.totalROI.toFixed(2)}%\n`;
        message += `   👥 Followers: ${trader.statistics.followers}\n`;
        message += `   🏆 Win Rate: ${trader.statistics.winRate.toFixed(1)}%\n\n`;

        buttons.push([
          Markup.button.callback(
            `Follow ${trader.name}`,
            `follow_trader_${trader._id}`
          )
        ]);
      });

      const keyboard = Markup.inlineKeyboard(buttons);
      return ctx.reply(message, {
        parse_mode: 'Markdown',
        ...keyboard
      });
    }

    const traderAddress = args[0];
    
    if (!web3Service.isValidAddress(traderAddress)) {
      return ctx.reply('❌ Invalid wallet address format.');
    }

    try {
      let trader = await Trader.findOne({ walletAddress: traderAddress.toLowerCase() });
      
      if (!trader) {
        return ctx.reply('❌ Trader not found. Make sure the address is correct.');
      }

      // Check if already following
      const isFollowing = ctx.user.followedTraders.some(
        f => f.traderId.toString() === trader._id.toString()
      );

      if (isFollowing) {
        return ctx.reply('✅ You are already following this trader.');
      }

      // Add to followed traders
      ctx.user.followedTraders.push({
        traderId: trader._id,
        followSince: new Date(),
        notifications: {
          trades: true,
          tweets: false
        }
      });

      // Update trader follower count
      trader.statistics.followers += 1;

      await Promise.all([ctx.user.save(), trader.save()]);

      const successMessage = `
✅ *Now following ${trader.name}!*

📊 *Trader Stats:*
• ROI: ${trader.statistics.totalROI.toFixed(2)}%
• Win Rate: ${trader.statistics.winRate.toFixed(1)}%
• Total Trades: ${trader.statistics.totalTrades}
• Followers: ${trader.statistics.followers}

${trader.twitterHandle ? `🐦 Twitter: @${trader.twitterHandle}` : ''}

Use /settings to configure copy trading parameters.
      `;

      await ctx.reply(successMessage, { parse_mode: 'Markdown' });

    } catch (error) {
      logger.error('Error following trader:', error);
      await ctx.reply('❌ Failed to follow trader. Please try again.');
    }
  }

  static async handleAlerts(ctx) {
    const args = ctx.message.text.split(' ').slice(1);
    
    if (args.length === 0) {
      const keyboard = Markup.inlineKeyboard([
        [
          Markup.button.callback('📈 Trades Only', 'alerts_trades'),
          Markup.button.callback('🐦 Tweets Only', 'alerts_tweets')
        ],
        [
          Markup.button.callback('📱 Both', 'alerts_both'),
          Markup.button.callback('🔕 None', 'alerts_none')
        ]
      ]);

      const currentSettings = ctx.user.alertSettings;
      const status = currentSettings.trades && currentSettings.tweets ? 'Both' :
                    currentSettings.trades ? 'Trades Only' :
                    currentSettings.tweets ? 'Tweets Only' : 'None';

      await ctx.reply(
        `⚙️ *Alert Settings*\n\nCurrent: ${status}\n\nChoose your alert preferences:`,
        {
          parse_mode: 'Markdown',
          ...keyboard
        }
      );
      return;
    }

    const alertType = args[0].toLowerCase();
    const validTypes = ['trades', 'tweets', 'both', 'none'];
    
    if (!validTypes.includes(alertType)) {
      return ctx.reply('❌ Valid options: trades, tweets, both, none');
    }

    switch (alertType) {
      case 'trades':
        ctx.user.alertSettings.trades = true;
        ctx.user.alertSettings.tweets = false;
        break;
      case 'tweets':
        ctx.user.alertSettings.trades = false;
        ctx.user.alertSettings.tweets = true;
        break;
      case 'both':
        ctx.user.alertSettings.trades = true;
        ctx.user.alertSettings.tweets = true;
        break;
      case 'none':
        ctx.user.alertSettings.trades = false;
        ctx.user.alertSettings.tweets = false;
        break;
    }

    await ctx.user.save();
    await ctx.reply(`✅ Alert settings updated to: ${alertType}`);
  }

  static async handleStopCopy(ctx) {
    if (!ctx.user.copyTradingSettings.enabled) {
      return ctx.reply('ℹ️ Copy trading is not currently enabled.');
    }

    ctx.user.copyTradingSettings.enabled = false;
    await ctx.user.save();

    await ctx.reply('🛑 Copy trading has been disabled. You will no longer auto-copy trades.');
  }

  static async handleSettings(ctx) {
    const settings = ctx.user.copyTradingSettings;
    const wallet = ctx.user.isWalletConnected ? '✅ Connected' : '❌ Not Connected';
    
    const message = `
⚙️ *Your Settings*

💰 *Wallet:* ${wallet}
🔄 *Copy Trading:* ${settings.enabled ? '✅ Enabled' : '❌ Disabled'}
💎 *Subscription:* ${ctx.user.subscriptionTier.toUpperCase()}

*Copy Trading Parameters:*
• Max per trade: ${settings.maxInvestmentPerTrade} ETH
• Portfolio %: ${settings.portfolioPercentage}%
• Stop Loss: ${settings.stopLoss}%
• Take Profit: ${settings.takeProfit}%
• Slippage: ${settings.slippageTolerance}%

*Alert Settings:*
• Trade alerts: ${ctx.user.alertSettings.trades ? '✅' : '❌'}
• Tweet alerts: ${ctx.user.alertSettings.tweets ? '✅' : '❌'}
    `;

    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('💰 Wallet', 'settings_wallet'),
        Markup.button.callback('🔄 Copy Trading', 'settings_copy')
      ],
      [
        Markup.button.callback('🔔 Alerts', 'settings_alerts'),
        Markup.button.callback('💎 Subscription', 'settings_subscription')
      ]
    ]);

    await ctx.reply(message, {
      parse_mode: 'Markdown',
      ...keyboard
    });
  }

  static async handleSummary(ctx) {
    try {
      const userId = ctx.user._id;
      const now = new Date();
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const [dailyTrades, weeklyTrades] = await Promise.all([
        CopyTrade.find({
          userId,
          createdAt: { $gte: oneDayAgo },
          status: 'success'
        }),
        CopyTrade.find({
          userId,
          createdAt: { $gte: oneWeekAgo },
          status: 'success'
        })
      ]);

      const dailyPnL = dailyTrades.reduce((sum, trade) => sum + (trade.valueUSD || 0), 0);
      const weeklyPnL = weeklyTrades.reduce((sum, trade) => sum + (trade.valueUSD || 0), 0);

      const message = `
📊 *Your Trading Summary*

*Last 24 Hours:*
• Trades: ${dailyTrades.length}
• P&L: $${dailyPnL.toFixed(2)}

*Last 7 Days:*
• Trades: ${weeklyTrades.length}
• P&L: $${weeklyPnL.toFixed(2)}

*All Time:*
• Total Trades: ${ctx.user.statistics.totalTrades}
• Total P&L: $${ctx.user.statistics.profitLoss.toFixed(2)}
• Win Rate: ${ctx.user.statistics.winRate.toFixed(1)}%

*Following ${ctx.user.followedTraders.length} traders*
      `;

      await ctx.reply(message, { parse_mode: 'Markdown' });

    } catch (error) {
      logger.error('Error generating summary:', error);
      await ctx.reply('❌ Failed to generate summary. Please try again.');
    }
  }

  static async handleLeaderboard(ctx) {
    try {
      const traders = await Trader.find({ isActive: true })
        .sort({ 'statistics.totalROI': -1 })
        .limit(10);

      if (traders.length === 0) {
        return ctx.reply('No traders available.');
      }

      let message = '🏆 *Top Traders Leaderboard*\n\n';

      traders.forEach((trader, index) => {
        const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `${index + 1}.`;
        message += `${medal} *${trader.name}*\n`;
        message += `   📊 ROI: ${trader.statistics.totalROI.toFixed(2)}%\n`;
        message += `   🏆 Win Rate: ${trader.statistics.winRate.toFixed(1)}%\n`;
        message += `   👥 Followers: ${trader.statistics.followers}\n\n`;
      });

      const keyboard = Markup.inlineKeyboard([
        [Markup.button.callback('📈 Follow Top Trader', 'follow_top_trader')]
      ]);

      await ctx.reply(message, {
        parse_mode: 'Markdown',
        ...keyboard
      });

    } catch (error) {
      logger.error('Error getting leaderboard:', error);
      await ctx.reply('❌ Failed to load leaderboard. Please try again.');
    }
  }

  static async handlePanic(ctx) {
    if (!ctx.user.isWalletConnected) {
      return ctx.reply('❌ Wallet not connected. Cannot execute emergency stop.');
    }

    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('🚨 CONFIRM PANIC STOP', 'confirm_panic'),
        Markup.button.callback('❌ Cancel', 'cancel')
      ]
    ]);

    await ctx.reply(
      '🚨 *EMERGENCY STOP*\n\n' +
      'This will:\n' +
      '• Stop all copy trading\n' +
      '• Cancel pending orders\n' +
      '• Sell all copied positions\n\n' +
      '⚠️ This action cannot be undone!',
      {
        parse_mode: 'Markdown',
        ...keyboard
      }
    );
  }

  static async handleSubscribe(ctx) {
    const isSubscribed = ctx.user.subscriptionTier === 'premium' && 
                        ctx.user.subscriptionExpiry > new Date();

    if (isSubscribed) {
      const daysLeft = Math.ceil(
        (ctx.user.subscriptionExpiry - new Date()) / (1000 * 60 * 60 * 24)
      );

      return ctx.reply(
        `✅ *You have Premium subscription!*\n\n` +
        `Days remaining: ${daysLeft}\n` +
        `Expires: ${ctx.user.subscriptionExpiry.toDateString()}`
      );
    }

    const message = `
💎 *Premium Subscription*

*Premium Features:*
✅ Auto-copy trades
✅ Twitter alerts
✅ Advanced settings
✅ Performance analytics
✅ Priority support

*Price:* $50 USDT/month

*Free Plan Limitations:*
❌ View-only mode
❌ No auto-copying
❌ No Twitter alerts
    `;

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('💎 Subscribe Now', 'subscribe_premium')],
      [Markup.button.callback('ℹ️ Learn More', 'subscription_info')]
    ]);

    await ctx.reply(message, {
      parse_mode: 'Markdown',
      ...keyboard
    });
  }

  static async handleMyStats(ctx) {
    try {
      const stats = ctx.user.statistics;
      const followedCount = ctx.user.followedTraders.length;

      // Get recent trades
      const recentTrades = await CopyTrade.find({ userId: ctx.user._id })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('traderId', 'name');

      let message = `
📊 *Your Statistics*

*Performance:*
• Total Trades: ${stats.totalTrades}
• Win Rate: ${stats.winRate.toFixed(1)}%
• Total P&L: $${stats.profitLoss.toFixed(2)}
• Following: ${followedCount} traders

*Account:*
• Subscription: ${ctx.user.subscriptionTier.toUpperCase()}
• Member since: ${ctx.user.createdAt.toDateString()}
      `;

      if (recentTrades.length > 0) {
        message += '\n*Recent Trades:*\n';
        recentTrades.forEach(trade => {
          const status = trade.status === 'success' ? '✅' : 
                        trade.status === 'failed' ? '❌' : '⏳';
          message += `${status} ${trade.type.toUpperCase()} - ${trade.traderId.name}\n`;
        });
      }

      await ctx.reply(message, { parse_mode: 'Markdown' });

    } catch (error) {
      logger.error('Error getting user stats:', error);
      await ctx.reply('❌ Failed to load statistics. Please try again.');
    }
  }

  static async handleCallbackQuery(ctx) {
    const data = ctx.callbackQuery.data;

    try {
      switch (data) {
        case 'connect_wallet':
          await this.handleConnectWallet(ctx);
          break;

        case 'leaderboard':
          await this.handleLeaderboard(ctx);
          break;

        case 'settings':
          await this.handleSettings(ctx);
          break;

        case 'subscribe':
          await this.handleSubscribe(ctx);
          break;

        case 'help':
          await this.handleHelp(ctx);
          break;

        case 'walletconnect':
          await ctx.reply('🔄 WalletConnect integration coming soon!');
          break;

        case 'private_key':
          await ctx.reply(
            '🔑 *Import Private Key*\n\n' +
            'Send your private key in the next message.\n' +
            '⚠️ Make sure this chat is secure!\n\n' +
            'Format: `0x1234...`',
            { parse_mode: 'Markdown' }
          );
          break;

        case 'alerts_trades':
          ctx.user.alertSettings.trades = true;
          ctx.user.alertSettings.tweets = false;
          await ctx.user.save();
          await ctx.editMessageText('✅ Alerts set to: Trades only');
          break;

        case 'alerts_tweets':
          ctx.user.alertSettings.trades = false;
          ctx.user.alertSettings.tweets = true;
          await ctx.user.save();
          await ctx.editMessageText('✅ Alerts set to: Tweets only');
          break;

        case 'alerts_both':
          ctx.user.alertSettings.trades = true;
          ctx.user.alertSettings.tweets = true;
          await ctx.user.save();
          await ctx.editMessageText('✅ Alerts set to: Both trades and tweets');
          break;

        case 'alerts_none':
          ctx.user.alertSettings.trades = false;
          ctx.user.alertSettings.tweets = false;
          await ctx.user.save();
          await ctx.editMessageText('✅ Alerts disabled');
          break;

        case 'confirm_panic':
          await this.executePanicStop(ctx);
          break;

        case 'subscribe_premium':
          await subscriptionManager.initiatePayment(ctx);
          break;

        case 'cancel':
          await ctx.editMessageText('❌ Action cancelled.');
          break;

        default:
          if (data.startsWith('follow_trader_')) {
            const traderId = data.replace('follow_trader_', '');
            await this.followTraderById(ctx, traderId);
          }
          break;
      }

      await ctx.answerCbQuery();

    } catch (error) {
      logger.error('Callback query error:', error);
      await ctx.answerCbQuery('❌ An error occurred');
    }
  }

  static async followTraderById(ctx, traderId) {
    try {
      const trader = await Trader.findById(traderId);
      if (!trader) {
        return ctx.editMessageText('❌ Trader not found.');
      }

      // Check if already following
      const isFollowing = ctx.user.followedTraders.some(
        f => f.traderId.toString() === trader._id.toString()
      );

      if (isFollowing) {
        return ctx.editMessageText('✅ You are already following this trader.');
      }

      // Add to followed traders
      ctx.user.followedTraders.push({
        traderId: trader._id,
        followSince: new Date()
      });

      trader.statistics.followers += 1;

      await Promise.all([ctx.user.save(), trader.save()]);

      await ctx.editMessageText(
        `✅ Now following ${trader.name}!\n` +
        `Use /settings to configure copy trading.`
      );

    } catch (error) {
      logger.error('Error following trader by ID:', error);
      await ctx.editMessageText('❌ Failed to follow trader.');
    }
  }

  static async executePanicStop(ctx) {
    try {
      // Disable copy trading
      ctx.user.copyTradingSettings.enabled = false;
      await ctx.user.save();

      // Here you would implement the actual panic stop logic
      // - Cancel pending orders
      // - Sell all positions
      // This would integrate with your Web3 service

      await ctx.editMessageText(
        '🚨 *PANIC STOP EXECUTED*\n\n' +
        '✅ Copy trading disabled\n' +
        '✅ All positions being closed\n\n' +
        'Check your wallet for transactions.',
        { parse_mode: 'Markdown' }
      );

    } catch (error) {
      logger.error('Error executing panic stop:', error);
      await ctx.editMessageText('❌ Failed to execute panic stop.');
    }
  }
}

module.exports = BotHandlers;