const { Telegraf, Markup } = require('telegraf');
const { User, Trader, Token } = require('../db/models/solana-models');
const solanaService = require('../solana/solanaService');
const jupiterService = require('../trade/jupiterService');
const copyTradingEngine = require('../trade/copyTradingEngine');
const pumpFunMonitor = require('../solana/pumpFunMonitor');
const { Keypair } = require('@solana/web3.js');
const bs58 = require('bs58');

class TelegramBot {
  constructor(token) {
    this.bot = new Telegraf(token);
    this.setupCommands();
    this.setupCallbacks();
  }

  setupCommands() {
    // Start command
    this.bot.start(async (ctx) => {
      const telegramId = ctx.from.id;
      
      try {
        let user = await User.findOne({ telegramId });
        
        if (!user) {
          // Generate new Solana wallet for user
          const wallet = Keypair.generate();
          
          user = new User({
            telegramId,
            username: ctx.from.username || `user_${telegramId}`,
            walletAddress: wallet.publicKey.toString(),
            walletPrivateKey: bs58.encode(wallet.secretKey),
            balance: { sol: 0 },
            copyTrading: {
              enabled: false,
              followedTraders: [],
              copyMode: 'fixed',
              fixedAmountSOL: 0.1,
              maxSlippageBps: 100,
              minTradeSOL: 0.01,
              maxTradeSOL: 1.0,
              maxDailyTrades: 20
            }
          });
          
          await user.save();
        }

        const welcomeMessage = `
🚀 *Welcome to Solana Pump.fun Copy Trading Bot!*

Your Solana wallet: \`${user.walletAddress}\`

💡 *Quick Start:*
• Send SOL to your wallet address above
• Use /traders to find traders to follow
• Use /follow to start copying trades
• Use /settings to configure your copy trading

📊 *Commands:*
/balance - Check your SOL balance
/traders - Browse top Pump.fun traders
/follow - Follow a trader
/unfollow - Unfollow a trader
/settings - Configure copy trading
/trades - View your recent trades
/help - Show all commands

⚠️ *Important:* This is a high-risk trading bot. Only invest what you can afford to lose!
        `;

        await ctx.replyWithMarkdown(welcomeMessage);

      } catch (error) {
        console.error('Start command error:', error);
        await ctx.reply('❌ Error setting up your account. Please try again.');
      }
    });

    // Balance command
    this.bot.command('balance', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first to create your account.');

        const balance = await solanaService.getBalance(user.walletAddress);
        const solPrice = await jupiterService.getSOLPriceUSD();
        
        user.balance.sol = balance;
        await user.save();

        const balanceMessage = `
💰 *Your Solana Balance*

SOL: ${balance.toFixed(6)} ($${(balance * solPrice).toFixed(2)})

Wallet: \`${user.walletAddress}\`

Copy Trading: ${user.copyTrading.enabled ? '✅ Enabled' : '❌ Disabled'}
        `;

        await ctx.replyWithMarkdown(balanceMessage);

      } catch (error) {
        console.error('Balance command error:', error);
        await ctx.reply('❌ Error fetching balance. Please try again.');
      }
    });

    // Traders command
    this.bot.command('traders', async (ctx) => {
      try {
        const traders = await Trader.find({ isActive: true })
          .sort({ 'statistics.totalVolumeSOL': -1 })
          .limit(10);

        if (traders.length === 0) {
          return ctx.reply('No active traders found yet.');
        }

        let message = '🏆 *Top Pump.fun Traders*\n\n';
        
        const buttons = [];
        for (let i = 0; i < traders.length; i++) {
          const trader = traders[i];
          const stats = trader.statistics;
          
          message += `${i + 1}. *${trader.name}*\n`;
          message += `   Volume: ${stats.totalVolumeSOL.toFixed(2)} SOL\n`;
          message += `   Trades: ${stats.pumpFunTrades}\n`;
          message += `   Success: ${stats.successRate.toFixed(1)}%\n`;
          message += `   Wallet: \`${trader.walletAddress.slice(0, 8)}...\`\n\n`;

          buttons.push([
            Markup.button.callback(`Follow ${trader.name}`, `follow_${trader._id}`)
          ]);
        }

        buttons.push([Markup.button.callback('🔄 Refresh', 'refresh_traders')]);

        await ctx.replyWithMarkdown(message, Markup.inlineKeyboard(buttons));

      } catch (error) {
        console.error('Traders command error:', error);
        await ctx.reply('❌ Error fetching traders. Please try again.');
      }
    });

    // Follow command
    this.bot.command('follow', async (ctx) => {
      const args = ctx.message.text.split(' ');
      
      if (args.length < 2) {
        return ctx.reply('Usage: /follow <wallet_address>\n\nExample: /follow 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
      }

      const walletAddress = args[1];

      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first to create your account.');

        // Find or create trader
        let trader = await Trader.findOne({ walletAddress });
        
        if (!trader) {
          // Create new trader
          trader = new Trader({
            walletAddress,
            name: `Trader ${walletAddress.slice(0, 8)}`,
            isActive: true,
            addedBy: user._id,
            statistics: {
              totalTrades: 0,
              pumpFunTrades: 0,
              totalVolumeSOL: 0,
              successRate: 0,
              avgTradeSOL: 0
            }
          });

          await trader.save();
          
          // Start monitoring this trader
          await pumpFunMonitor.addTrader(trader);
        }

        // Check if already following
        const isAlreadyFollowing = user.copyTrading.followedTraders.some(
          traderId => traderId.toString() === trader._id.toString()
        );

        if (isAlreadyFollowing) {
          return ctx.reply(`❌ You are already following ${trader.name}`);
        }

        // Add to followed traders
        user.copyTrading.followedTraders.push(trader._id);
        await user.save();

        const followMessage = `
✅ *Now following ${trader.name}*

Wallet: \`${trader.walletAddress}\`
Total Trades: ${trader.statistics.totalTrades}
Volume: ${trader.statistics.totalVolumeSOL.toFixed(2)} SOL

⚠️ Make sure to enable copy trading with /settings to start copying trades!
        `;

        await ctx.replyWithMarkdown(followMessage);

      } catch (error) {
        console.error('Follow command error:', error);
        await ctx.reply('❌ Error following trader. Please check the wallet address and try again.');
      }
    });

    // Settings command
    this.bot.command('settings', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first to create your account.');

        const settings = user.copyTrading;
        
        const settingsMessage = `
⚙️ *Copy Trading Settings*

Status: ${settings.enabled ? '✅ Enabled' : '❌ Disabled'}
Mode: ${settings.copyMode}
${settings.copyMode === 'fixed' ? `Fixed Amount: ${settings.fixedAmountSOL} SOL` : ''}
${settings.copyMode === 'percentage' ? `Copy Percentage: ${settings.copyPercentage}%` : ''}

Limits:
• Min Trade: ${settings.minTradeSOL} SOL
• Max Trade: ${settings.maxTradeSOL} SOL  
• Max Daily Trades: ${settings.maxDailyTrades}
• Max Slippage: ${(settings.maxSlippageBps / 100).toFixed(1)}%

Following ${settings.followedTraders.length} traders
        `;

        const buttons = [
          [Markup.button.callback(settings.enabled ? '🛑 Disable' : '✅ Enable', 'toggle_copy')],
          [Markup.button.callback('💰 Set Amount', 'set_amount'), Markup.button.callback('📊 Set Limits', 'set_limits')],
          [Markup.button.callback('👥 Manage Traders', 'manage_traders')],
          [Markup.button.callback('🔄 Refresh', 'refresh_settings')]
        ];

        await ctx.replyWithMarkdown(settingsMessage, Markup.inlineKeyboard(buttons));

      } catch (error) {
        console.error('Settings command error:', error);
        await ctx.reply('❌ Error loading settings. Please try again.');
      }
    });

    // Trades command
    this.bot.command('trades', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first to create your account.');

        const recentTrades = await copyTradingEngine.getUserCopyStats(user._id, 7);
        
        if (!recentTrades || recentTrades.totalTrades === 0) {
          return ctx.reply('📈 No recent copy trades found.\n\nStart following traders and enable copy trading to see your trades here!');
        }

        const tradesMessage = `
📊 *Your Trading Stats (Last 7 Days)*

Total Trades: ${recentTrades.totalTrades}
Success Rate: ${recentTrades.successRate?.toFixed(1)}%
Total Volume: ${recentTrades.totalVolume.toFixed(4)} SOL
Avg Trade Size: ${recentTrades.avgTradeSize.toFixed(4)} SOL

💡 Use /history for detailed trade history
        `;

        await ctx.replyWithMarkdown(tradesMessage);

      } catch (error) {
        console.error('Trades command error:', error);
        await ctx.reply('❌ Error fetching trades. Please try again.');
      }
    });

    // Help command
    this.bot.command('help', async (ctx) => {
      const helpMessage = `
🤖 *Solana Pump.fun Copy Trading Bot Help*

*Main Commands:*
/start - Create account & get wallet
/balance - Check SOL balance
/traders - Browse top traders
/follow <wallet> - Follow a trader
/unfollow <wallet> - Unfollow a trader
/settings - Configure copy trading
/trades - View your stats
/history - Detailed trade history

*Quick Actions:*
/enable - Enable copy trading
/disable - Disable copy trading
/status - Bot status

*Safety Features:*
• Automatic slippage protection
• Daily trade limits
• Balance monitoring
• Emergency stop

⚠️ *Risk Warning:*
This bot copies trades automatically. Pump.fun tokens are highly volatile. Only use funds you can afford to lose.

💡 *Tips:*
• Start with small amounts
• Monitor your followed traders
• Set appropriate limits
• Keep SOL for transaction fees

Need help? Contact @YourSupportUsername
        `;

        await ctx.replyWithMarkdown(helpMessage);
    });

    // Quick enable/disable commands
    this.bot.command('enable', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first.');

        if (user.copyTrading.followedTraders.length === 0) {
          return ctx.reply('❌ Please follow at least one trader before enabling copy trading.\n\nUse /traders to find traders to follow.');
        }

        user.copyTrading.enabled = true;
        await user.save();

        // Reload user in copy trading engine
        await copyTradingEngine.loadActiveUsers();

        await ctx.reply('✅ Copy trading enabled! You will now copy trades from your followed traders.');

      } catch (error) {
        console.error('Enable command error:', error);
        await ctx.reply('❌ Error enabling copy trading.');
      }
    });

    this.bot.command('disable', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return ctx.reply('Please use /start first.');

        user.copyTrading.enabled = false;
        await user.save();

        await copyTradingEngine.emergencyStopUser(user._id);

        await ctx.reply('🛑 Copy trading disabled. You will no longer copy any trades.');

      } catch (error) {
        console.error('Disable command error:', error);
        await ctx.reply('❌ Error disabling copy trading.');
      }
    });

    // Status command
    this.bot.command('status', async (ctx) => {
      try {
        const engineStatus = copyTradingEngine.getStatus();
        const monitorStatus = pumpFunMonitor.getMonitoringStatus();

        const statusMessage = `
🤖 *Bot Status*

Copy Engine: ${engineStatus.isActive ? '✅ Running' : '❌ Stopped'}
Pump.fun Monitor: ${monitorStatus.isMonitoring ? '✅ Active' : '❌ Stopped'}
Active Users: ${engineStatus.activeUsers}
Queue Length: ${engineStatus.queueLength}
Monitored Wallets: ${monitorStatus.monitoredWallets.length}

Jupiter Service: ${engineStatus.jupiterStatus?.initialized ? '✅ Ready' : '❌ Not Ready'}
Last Processed Slot: ${monitorStatus.lastProcessedSlot}
        `;

        await ctx.replyWithMarkdown(statusMessage);

      } catch (error) {
        console.error('Status command error:', error);
        await ctx.reply('❌ Error fetching status.');
      }
    });
  }

  setupCallbacks() {
    // Toggle copy trading
    this.bot.action('toggle_copy', async (ctx) => {
      try {
        const user = await this.getUser(ctx.from.id);
        if (!user) return;

        user.copyTrading.enabled = !user.copyTrading.enabled;
        await user.save();

        if (user.copyTrading.enabled) {
          await copyTradingEngine.loadActiveUsers();
        } else {
          await copyTradingEngine.emergencyStopUser(user._id);
        }

        await ctx.answerCbQuery(`Copy trading ${user.copyTrading.enabled ? 'enabled' : 'disabled'}`);
        
        // Refresh settings
        await ctx.deleteMessage();
        await ctx.scene.reenter();

      } catch (error) {
        console.error('Toggle copy error:', error);
        await ctx.answerCbQuery('Error toggling copy trading');
      }
    });

    // Follow trader callback
    this.bot.action(/follow_(.+)/, async (ctx) => {
      try {
        const traderId = ctx.match[1];
        const user = await this.getUser(ctx.from.id);
        if (!user) return;

        const trader = await Trader.findById(traderId);
        if (!trader) {
          return ctx.answerCbQuery('Trader not found');
        }

        // Check if already following
        const isAlreadyFollowing = user.copyTrading.followedTraders.some(
          id => id.toString() === traderId
        );

        if (isAlreadyFollowing) {
          return ctx.answerCbQuery('Already following this trader');
        }

        user.copyTrading.followedTraders.push(traderId);
        await user.save();

        await ctx.answerCbQuery(`Now following ${trader.name}`);

      } catch (error) {
        console.error('Follow callback error:', error);
        await ctx.answerCbQuery('Error following trader');
      }
    });

    // Set amount callback
    this.bot.action('set_amount', async (ctx) => {
      await ctx.answerCbQuery();
      await ctx.reply(
        '💰 Send the fixed amount of SOL you want to copy with each trade:\n\n' +
        'Example: 0.1\n\n' +
        'This will be the amount spent on each copy trade.',
        { reply_markup: { force_reply: true } }
      );
      
      // Store the context for the next message
      ctx.session = { waitingFor: 'copy_amount' };
    });

    // Refresh callbacks
    this.bot.action('refresh_traders', async (ctx) => {
      await ctx.answerCbQuery('Refreshing...');
      await ctx.deleteMessage();
      return ctx.scene.reenter();
    });

    this.bot.action('refresh_settings', async (ctx) => {
      await ctx.answerCbQuery('Refreshing...');
      await ctx.deleteMessage();
      return ctx.scene.reenter();
    });
  }

  // Handle text messages for settings input
  setupTextHandlers() {
    this.bot.on('text', async (ctx) => {
      if (!ctx.session || !ctx.session.waitingFor) return;

      const user = await this.getUser(ctx.from.id);
      if (!user) return;

      try {
        if (ctx.session.waitingFor === 'copy_amount') {
          const amount = parseFloat(ctx.message.text);
          
          if (isNaN(amount) || amount <= 0) {
            return ctx.reply('❌ Please enter a valid positive number');
          }

          if (amount > user.balance.sol) {
            return ctx.reply(`❌ Amount exceeds your balance (${user.balance.sol.toFixed(6)} SOL)`);
          }

          user.copyTrading.copyMode = 'fixed';
          user.copyTrading.fixedAmountSOL = amount;
          await user.save();

          ctx.session = null;
          
          await ctx.reply(`✅ Copy amount set to ${amount} SOL`);
        }

      } catch (error) {
        console.error('Text handler error:', error);
        await ctx.reply('❌ Error processing input');
      }
    });
  }

  async getUser(telegramId) {
    try {
      return await User.findOne({ telegramId });
    } catch (error) {
      console.error('Error getting user:', error);
      return null;
    }
  }

  // Set up trade notifications
  setupNotifications() {
    // Listen for completed copy trades
    copyTradingEngine.on('copyTradeCompleted', async (data) => {
      const { copyTrade, user, originalTrade } = data;
      
      try {
        const message = `
✅ *Copy Trade Completed*

Copied: ${originalTrade.tokenSymbol} ${copyTrade.type.toUpperCase()}
Amount: ${copyTrade.executedAmountSOL} SOL
Token: ${copyTrade.receivedTokenAmount} ${originalTrade.tokenSymbol}
Trader: ${originalTrade.traderAddress.slice(0, 8)}...

Transaction: \`${copyTrade.signature}\`
        `;

        await this.bot.telegram.sendMessage(user.telegramId, message, { parse_mode: 'Markdown' });

      } catch (error) {
        console.error('Error sending trade notification:', error);
      }
    });

    // Listen for failed copy trades
    copyTradingEngine.on('copyTradeFailed', async (data) => {
      const { followerTelegramId, originalTrade, error } = data;
      
      try {
        const message = `
❌ *Copy Trade Failed*

Token: ${originalTrade.tokenSymbol}
Type: ${originalTrade.type.toUpperCase()}
Reason: ${error}

Please check your balance and settings.
        `;

        await this.bot.telegram.sendMessage(followerTelegramId, message, { parse_mode: 'Markdown' });

      } catch (error) {
        console.error('Error sending failure notification:', error);
      }
    });

    // Listen for new Pump.fun trades (for notifications)
    pumpFunMonitor.on('newPumpFunTrade', async (data) => {
      const { trader, trade } = data;
      
      try {
        // Find users following this trader who want notifications
        const followers = await User.find({
          'copyTrading.followedTraders': trader._id,
          'notifications.newTrades': true
        });

        const message = `
🔥 *New Pump.fun Trade Alert*

Trader: ${trader.name}
Action: ${trade.type.toUpperCase()} ${trade.tokenSymbol}
Amount: ${trade.solAmount.toFixed(4)} SOL
${trade.pricePerToken ? `Price: ${trade.pricePerToken.toFixed(8)} SOL` : ''}

${trade.type === 'buy' ? '🟢' : '🔴'} This trade ${user.copyTrading.enabled ? 'will be copied' : 'would be copied if enabled'}
        `;

        for (const follower of followers) {
          try {
            await this.bot.telegram.sendMessage(follower.telegramId, message, { parse_mode: 'Markdown' });
          } catch (notificationError) {
            console.error(`Error sending notification to ${follower.telegramId}:`, notificationError);
          }
        }

      } catch (error) {
        console.error('Error processing trade alert:', error);
      }
    });
  }

  launch() {
    this.setupTextHandlers();
    this.setupNotifications();
    
    this.bot.launch();
    console.log('🤖 Solana Copy Trading Bot started successfully');

    // Graceful shutdown
    process.once('SIGINT', () => this.bot.stop('SIGINT'));
    process.once('SIGTERM', () => this.bot.stop('SIGTERM'));

    return this.bot;
  }
}

module.exports = TelegramBot;