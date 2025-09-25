# 🚀 Solana Pump.fun Copy Trading Bot

A sophisticated Telegram bot for copy trading Pump.fun tokens on Solana with real-time monitoring, Jupiter DEX integration, and automated trade execution.

## ✨ Features

### 🔥 Pump.fun Integration
- **Real-time Monitoring**: Track all Pump.fun token launches and trades
- **Trader Following**: Follow successful Pump.fun traders automatically  
- **Token Discovery**: Find trending tokens and top performers
- **Metadata Fetching**: Get complete token information including social links

### 💰 Copy Trading Engine
- **Automatic Trade Copying**: Copy trades from followed traders instantly
- **Multiple Copy Modes**: Fixed amount, percentage-based, or ratio copying
- **Smart Risk Management**: Slippage protection, trade limits, daily caps
- **Balance Management**: Automatic SOL balance tracking and updates

### 🔄 Jupiter DEX Integration
- **Best Price Routing**: Get optimal swap routes through Jupiter Aggregator
- **Multiple DEX Support**: Access to all major Solana DEXs
- **Low Slippage**: Advanced routing for minimal price impact
- **Fast Execution**: High-priority transactions with proper fee management

### 🤖 Telegram Bot Interface
- **User-Friendly Commands**: Intuitive commands for all functions
- **Real-time Notifications**: Get notified of new trades and opportunities
- **Portfolio Tracking**: View your trades, stats, and performance
- **Settings Management**: Configure copy trading parameters easily

### 🔐 Security & Safety
- **Non-Custodial**: Users control their own wallets and keys
- **Risk Controls**: Multiple safety mechanisms and trade limits
- **Emergency Stop**: Instant disable for copy trading
- **Secure Key Storage**: Encrypted private key storage

## 🚀 Quick Start

### 1. Installation

```bash
# Clone the repository
git clone <repository-url>
cd solana-pumpfun-copybot

# Install Solana-specific dependencies
npm install --package-file package-solana.json

# Or install dependencies manually
npm install @solana/web3.js @jup-ag/core @metaplex-foundation/mpl-token-metadata telegraf mongoose winston bs58
```

### 2. Environment Setup

Create `.env.solana` file:

```env
# Database
MONGODB_URI=mongodb://localhost:27017/solana-copybot

# Telegram Bot
TELEGRAM_BOT_TOKEN=your_telegram_bot_token_here

# Solana Configuration
SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
SOLANA_WS_URL=wss://api.mainnet-beta.solana.com

# Pump.fun Configuration  
PUMP_FUN_PROGRAM_ID=6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P
PUMP_FUN_CURVE_STATE=your_curve_state_address
PUMP_FUN_FEE_RECIPIENT=your_fee_recipient_address

# Jupiter Configuration
JUPITER_API_URL=https://quote-api.jup.ag/v6
JUPITER_SWAP_API_URL=https://quote-api.jup.ag/v6/swap

# Optional: Enhanced RPC (recommended for production)
# HELIUS_RPC_URL=https://mainnet.helius-rpc.com/?api-key=your_key
# QUICKNODE_RPC_URL=https://your-endpoint.quiknode.pro/your_key/

# Logging
LOG_LEVEL=info
NODE_ENV=production
```

### 3. Database Setup

Start MongoDB:
```bash
# Using Docker
docker run -d -p 27017:27017 --name mongodb mongo:latest

# Or install MongoDB locally
# Follow MongoDB installation guide for your OS
```

### 4. Telegram Bot Setup

1. Create a new bot with [@BotFather](https://t.me/BotFather)
2. Get your bot token
3. Add the token to your `.env.solana` file
4. Set bot commands in BotFather:

```
start - Create account & get wallet
balance - Check SOL balance  
traders - Browse top Pump.fun traders
follow - Follow a trader
unfollow - Unfollow a trader
settings - Configure copy trading
trades - View your trading stats
history - Detailed trade history
enable - Enable copy trading
disable - Disable copy trading
help - Show all commands
status - Bot status
```

### 5. Start the Bot

```bash
# Start with Node.js
node start-solana.js

# Or start directly
node src/index-solana.js

# With PM2 (recommended for production)
pm2 start src/index-solana.js --name "solana-copybot"
```

## 📱 User Guide

### Getting Started

1. **Start the bot**: Send `/start` to your bot
2. **Fund your wallet**: Send SOL to the generated wallet address
3. **Find traders**: Use `/traders` to browse top performers
4. **Follow traders**: Use `/follow <wallet_address>` or click Follow buttons
5. **Configure settings**: Use `/settings` to set up copy trading
6. **Enable copying**: Use `/enable` to start copying trades

### Commands Reference

#### Main Commands
- `/start` - Create account and get your Solana wallet
- `/balance` - Check your current SOL balance
- `/traders` - Browse top Pump.fun traders by volume and success rate
- `/follow <wallet>` - Follow a specific trader by wallet address
- `/unfollow <wallet>` - Unfollow a trader
- `/settings` - Configure your copy trading settings
- `/trades` - View your recent trading statistics
- `/history` - Get detailed trade history

#### Quick Actions
- `/enable` - Enable copy trading (shortcut)
- `/disable` - Disable copy trading (shortcut)
- `/status` - Check bot and service status
- `/help` - Show complete help guide

### Copy Trading Settings

#### Copy Modes
1. **Fixed Amount**: Copy with a fixed SOL amount per trade
2. **Percentage**: Copy a percentage of the original trade size
3. **Ratio**: Copy proportional to your balance vs trader's balance

#### Risk Controls
- **Min/Max Trade Size**: Set minimum and maximum SOL amounts
- **Daily Trade Limit**: Limit number of trades per day
- **Slippage Protection**: Set maximum acceptable slippage
- **Balance Threshold**: Maintain minimum SOL for fees

#### Trading Hours
- Set specific hours when copy trading is active
- Useful for managing exposure during volatile periods

## 🔧 Configuration

### Advanced RPC Configuration

For better performance, use premium RPC providers:

```env
# Helius (recommended)
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=your_key

# QuickNode
SOLANA_RPC_URL=https://your-endpoint.quiknode.pro/your_key/

# Alchemy
SOLANA_RPC_URL=https://solana-mainnet.g.alchemy.com/v2/your_key
```

### MongoDB Configuration

```env
# Local MongoDB
MONGODB_URI=mongodb://localhost:27017/solana-copybot

# MongoDB Atlas
MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/solana-copybot

# With authentication
MONGODB_URI=mongodb://username:password@localhost:27017/solana-copybot
```

### Performance Tuning

```env
# Increase monitoring frequency (careful with RPC limits)
MONITORING_INTERVAL_MS=1000

# Adjust transaction priority
PRIORITY_FEE_MULTIPLIER=1.5

# Set compute unit limits
COMPUTE_UNIT_LIMIT=200000
COMPUTE_UNIT_PRICE=2000
```

## 🏗️ Architecture

### Core Components

1. **Solana Service** (`src/solana/solanaService.js`)
   - Blockchain interaction and connection management
   - Transaction parsing and wallet monitoring
   - Token metadata fetching via Metaplex

2. **Pump.fun Monitor** (`src/solana/pumpFunMonitor.js`)
   - Real-time monitoring of Pump.fun program
   - Trade detection and parsing
   - Trader activity tracking

3. **Jupiter Service** (`src/trade/jupiterService.js`)
   - DEX aggregation and routing
   - Trade execution and slippage protection
   - Price discovery and validation

4. **Copy Trading Engine** (`src/trade/copyTradingEngine.js`)
   - Trade replication logic
   - Risk management and validation
   - User settings enforcement

5. **Telegram Bot** (`src/bot/telegramBot-solana.js`)
   - User interface and command handling
   - Notifications and updates
   - Settings management

### Database Models

- **Users**: Telegram users with Solana wallets and settings
- **Traders**: Followed traders with statistics and performance data
- **Trades**: Original Pump.fun trades with metadata
- **Copy Trades**: User copy trade records and results
- **Tokens**: Pump.fun token information and trading stats

## 🚨 Risk Management

### Built-in Safety Features

1. **Slippage Protection**: Automatic slippage limits on all trades
2. **Balance Monitoring**: Continuous balance checking before trades
3. **Trade Validation**: Multiple validation steps before execution
4. **Emergency Stop**: Instant disable mechanism for all copy trading
5. **Daily Limits**: Maximum trades and volume per day
6. **Minimum Balances**: Ensure sufficient SOL for transaction fees

### Best Practices

1. **Start Small**: Begin with small copy amounts to test the system
2. **Monitor Performance**: Regularly check your followed traders' performance
3. **Set Conservative Limits**: Use reasonable daily and per-trade limits
4. **Keep SOL for Fees**: Always maintain SOL balance for transaction fees
5. **Regular Reviews**: Periodically review and adjust your settings

### Risk Warnings

- **High Volatility**: Pump.fun tokens are extremely volatile
- **Potential Losses**: Copy trading can result in significant losses
- **Smart Contract Risk**: Potential bugs in Pump.fun or Jupiter contracts
- **Slippage Risk**: High slippage possible during volatile periods
- **Rug Pull Risk**: Some Pump.fun tokens may be scams

## 🔍 Monitoring & Analytics

### System Health

Monitor bot performance:
```bash
# Check bot status
curl http://localhost:3000/health

# View logs
tail -f logs/combined.log

# Check with PM2
pm2 status
pm2 logs solana-copybot
```

### Trading Analytics

Track your performance:
- Use `/trades` for recent statistics
- Use `/history` for detailed trade records
- Monitor followed traders' success rates
- Review daily/weekly performance summaries

## 🛠️ Development

### Project Structure

```
src/
├── bot/                    # Telegram bot interface
│   └── telegramBot-solana.js
├── solana/                 # Solana blockchain services
│   ├── solanaService.js
│   └── pumpFunMonitor.js
├── trade/                  # Trading and copy logic
│   ├── jupiterService.js
│   └── copyTradingEngine.js
├── db/                     # Database models
│   └── models/
│       └── solana-models.js
└── index-solana.js         # Main application entry
```

### Adding New Features

1. **New Commands**: Add to `telegramBot-solana.js`
2. **Trading Logic**: Extend `copyTradingEngine.js`
3. **Blockchain Features**: Modify `solanaService.js`
4. **Database Changes**: Update `solana-models.js`

### Testing

```bash
# Install test dependencies
npm install --save-dev jest supertest

# Run tests
npm test

# Test specific components
npm run test:solana
npm run test:jupiter
npm run test:copytrading
```

## 📈 Performance Optimization

### RPC Optimization
- Use premium RPC providers (Helius, QuickNode, Alchemy)
- Implement connection pooling
- Add request caching for metadata
- Use WebSocket connections for real-time updates

### Database Optimization
- Add proper indexes for queries
- Implement data archiving for old trades
- Use connection pooling
- Consider read replicas for analytics

### Application Optimization
- Implement Redis for caching
- Use worker processes for heavy computation
- Optimize transaction priority fees
- Add request rate limiting

## 🔒 Security Considerations

### Private Key Management
- Keys are encrypted in the database
- Use environment variables for sensitive data
- Consider hardware wallet integration
- Implement key rotation mechanisms

### API Security
- Rate limit all endpoints
- Validate all user inputs
- Use HTTPS in production
- Implement proper authentication

### Monitoring Security
- Monitor for unusual trading patterns
- Set up alerts for large trades
- Track failed transactions
- Monitor wallet balance changes

## 📞 Support & Troubleshooting

### Common Issues

1. **Connection Errors**
   - Check RPC URL and network connectivity
   - Verify Solana network status
   - Try different RPC providers

2. **Trade Failures**
   - Ensure sufficient SOL balance
   - Check slippage settings
   - Verify token liquidity

3. **Bot Not Responding**
   - Check Telegram token
   - Verify MongoDB connection
   - Review error logs

### Getting Help

- Check the logs in `logs/` directory
- Review configuration in `.env.solana`
- Verify all required dependencies are installed
- Check Solana network status and RPC endpoints

### Debug Mode

Enable debug logging:
```env
LOG_LEVEL=debug
```

## 📋 License

MIT License - see LICENSE file for details

## ⚠️ Disclaimer

This software is for educational purposes only. Trading cryptocurrencies involves substantial risk and may result in significant losses. Users are responsible for their own trading decisions and should never invest more than they can afford to lose. The developers are not responsible for any financial losses incurred while using this software.

---

Built with ❤️ for the Solana community

🔗 **Solana Mainnet** | 🚀 **Pump.fun Integration** | ⚡ **Jupiter DEX**