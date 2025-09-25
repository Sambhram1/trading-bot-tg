const mongoose = require('mongoose');

// User Schema for Solana bot
const userSchema = new mongoose.Schema({
  telegramId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  username: String,
  firstName: String,
  lastName: String,
  
  // Solana wallet info
  walletAddress: {
    type: String, // Base58 encoded public key
    index: true
  },
  walletType: {
    type: String,
    enum: ['phantom', 'solflare', 'private_key', 'keypair'],
    default: 'phantom'
  },
  encryptedPrivateKey: {
    type: String, // Encrypted private key for auto-copy
    select: false
  },
  isWalletConnected: {
    type: Boolean,
    default: false
  },
  
  // Subscription info
  subscriptionTier: {
    type: String,
    enum: ['free', 'premium'],
    default: 'free'
  },
  subscriptionExpiry: Date,
  botPassTokens: {
    type: Number,
    default: 0
  },
  
  // Copy trading settings
  copyTradingSettings: {
    enabled: {
      type: Boolean,
      default: false
    },
    maxCopyPercentage: {
      type: Number,
      default: 5.0, // 5% of SOL balance
      min: 0.1,
      max: 50.0
    },
    maxCopyAmountSOL: {
      type: Number,
      default: 0.1,
      min: 0.001,
      max: 10.0
    },
    slippageTolerance: {
      type: Number,
      default: 5.0, // 5%
      min: 0.1,
      max: 20.0
    },
    priorityFee: {
      type: Number,
      default: 0.0001, // SOL
      min: 0,
      max: 0.01
    },
    autoCopyDelay: {
      type: Number,
      default: 1000, // 1 second delay
      min: 0,
      max: 10000
    }
  },
  
  // Followed traders
  followedTraders: [{
    traderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Trader'
    },
    followSince: {
      type: Date,
      default: Date.now
    },
    notifications: {
      trades: {
        type: Boolean,
        default: true
      },
      tweets: {
        type: Boolean,
        default: false
      }
    },
    copyEnabled: {
      type: Boolean,
      default: false
    }
  }],
  
  // Alert settings
  alertSettings: {
    pumpFunTrades: {
      type: Boolean,
      default: true
    },
    tweets: {
      type: Boolean,
      default: false
    },
    priceAlerts: {
      type: Boolean,
      default: false
    },
    dailySummary: {
      type: Boolean,
      default: false
    }
  },
  
  // Statistics
  statistics: {
    totalTrades: {
      type: Number,
      default: 0
    },
    totalVolumeSOL: {
      type: Number,
      default: 0
    },
    profitLossSOL: {
      type: Number,
      default: 0
    },
    winRate: {
      type: Number,
      default: 0
    },
    largestWinSOL: {
      type: Number,
      default: 0
    },
    largestLossSOL: {
      type: Number,
      default: 0
    }
  },
  
  createdAt: {
    type: Date,
    default: Date.now
  },
  lastActive: {
    type: Date,
    default: Date.now
  }
});

// Trader Schema
const traderSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  walletAddress: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  twitterHandle: String,
  twitterUserId: String,
  description: String,
  isVerified: {
    type: Boolean,
    default: false
  },
  isActive: {
    type: Boolean,
    default: true
  },
  
  // Performance metrics
  statistics: {
    totalTrades: {
      type: Number,
      default: 0
    },
    winRate: {
      type: Number,
      default: 0
    },
    totalROIPercentage: {
      type: Number,
      default: 0
    },
    totalVolumeSOL: {
      type: Number,
      default: 0
    },
    followers: {
      type: Number,
      default: 0
    },
    avgTradeSOL: {
      type: Number,
      default: 0
    },
    pumpFunTrades: {
      type: Number,
      default: 0
    }
  },
  
  performanceFee: {
    type: Number,
    default: 1.0 // 1%
  },
  
  createdAt: {
    type: Date,
    default: Date.now
  },
  lastTradeAt: Date,
  lastPumpFunTradeAt: Date
});

// Trade Schema for Pump.fun trades
const tradeSchema = new mongoose.Schema({
  signature: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  traderAddress: {
    type: String,
    required: true,
    index: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader'
  },
  
  // Trade details
  type: {
    type: String,
    enum: ['buy', 'sell'],
    required: true
  },
  tokenMint: {
    type: String,
    required: true,
    index: true
  },
  tokenSymbol: String,
  tokenName: String,
  tokenImage: String,
  
  // Amounts
  solAmount: {
    type: Number,
    required: true
  },
  tokenAmount: {
    type: String, // Use string for large token amounts
    required: true
  },
  
  // Price info
  pricePerToken: Number,
  marketCapUSD: Number,
  
  // Pump.fun specific
  isPumpFunToken: {
    type: Boolean,
    default: true
  },
  pumpFunBondingCurve: String,
  pumpFunMetadata: {
    website: String,
    twitter: String,
    telegram: String,
    description: String
  },
  
  // Blockchain info
  slot: Number,
  blockTime: Number,
  timestamp: {
    type: Date,
    required: true
  },
  
  // Copy trades
  copied: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    signature: String,
    solAmount: Number,
    tokenAmount: String,
    status: {
      type: String,
      enum: ['pending', 'success', 'failed'],
      default: 'pending'
    },
    copiedAt: {
      type: Date,
      default: Date.now
    },
    errorMessage: String
  }],
  
  metadata: mongoose.Schema.Types.Mixed
});

// Copy Trade Schema
const copyTradeSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  originalTradeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trade',
    required: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader',
    required: true
  },
  
  // Transaction info
  signature: String,
  status: {
    type: String,
    enum: ['pending', 'success', 'failed', 'cancelled'],
    default: 'pending'
  },
  
  // Trade details
  type: {
    type: String,
    enum: ['buy', 'sell'],
    required: true
  },
  tokenMint: {
    type: String,
    required: true
  },
  solAmount: Number,
  tokenAmount: String,
  
  // Execution details
  priorityFee: Number,
  computeUnits: Number,
  slippage: Number,
  executionTime: Number, // milliseconds
  
  // Results
  actualSolSpent: Number,
  actualTokensReceived: String,
  priceImpact: Number,
  
  // Fees
  jupiterFee: Number,
  performanceFee: Number,
  
  errorMessage: String,
  createdAt: {
    type: Date,
    default: Date.now
  },
  executedAt: Date
});

// Pump.fun Token Schema
const tokenSchema = new mongoose.Schema({
  mint: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  symbol: String,
  name: String,
  description: String,
  image: String,
  
  // Pump.fun specific
  bondingCurve: String,
  creator: String,
  createdAt: Date,
  
  // Market data
  currentPrice: Number,
  marketCapUSD: Number,
  totalSupply: String,
  
  // Social links
  website: String,
  twitter: String,
  telegram: String,
  
  // Metadata
  metadataUri: String,
  verified: {
    type: Boolean,
    default: false
  },
  
  // Trading stats
  tradingStats: {
    totalTrades: {
      type: Number,
      default: 0
    },
    totalVolumeSOL: {
      type: Number,
      default: 0
    },
    uniqueTraders: {
      type: Number,
      default: 0
    },
    priceChange24h: Number,
    lastTradeAt: Date
  },
  
  lastUpdated: {
    type: Date,
    default: Date.now
  }
});

// Tweet Schema (same as before but with Solana focus)
const tweetSchema = new mongoose.Schema({
  tweetId: {
    type: String,
    required: true,
    unique: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader'
  },
  twitterUserId: String,
  text: {
    type: String,
    required: true
  },
  detectedTokens: [{
    symbol: String,
    mint: String, // Solana mint address
    confidence: Number
  }],
  engagement: {
    likes: Number,
    retweets: Number,
    replies: Number
  },
  sentiment: {
    type: String,
    enum: ['bullish', 'bearish', 'neutral'],
    default: 'neutral'
  },
  createdAt: {
    type: Date,
    required: true
  },
  notifiedUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }]
});

// Subscription Schema
const subscriptionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  tier: {
    type: String,
    enum: ['premium'],
    required: true
  },
  
  // Payment info
  signature: String, // Solana transaction signature
  paymentMethod: {
    type: String,
    enum: ['USDC', 'SOL', 'BOTPASS'],
    default: 'USDC'
  },
  amount: Number,
  
  // Subscription period
  startDate: {
    type: Date,
    default: Date.now
  },
  endDate: {
    type: Date,
    required: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  autoRenew: {
    type: Boolean,
    default: false
  },
  
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Price Alert Schema
const priceAlertSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  tokenMint: {
    type: String,
    required: true
  },
  tokenSymbol: String,
  
  alertType: {
    type: String,
    enum: ['price_above', 'price_below', 'market_cap_above', 'volume_surge'],
    required: true
  },
  
  targetValue: {
    type: Number,
    required: true
  },
  currentValue: Number,
  
  isTriggered: {
    type: Boolean,
    default: false
  },
  triggeredAt: Date,
  
  createdAt: {
    type: Date,
    default: Date.now
  },
  expiresAt: Date
});

// Create models
const User = mongoose.model('User', userSchema);
const Trader = mongoose.model('Trader', traderSchema);
const Trade = mongoose.model('Trade', tradeSchema);
const CopyTrade = mongoose.model('CopyTrade', copyTradeSchema);
const Token = mongoose.model('Token', tokenSchema);
const Tweet = mongoose.model('Tweet', tweetSchema);
const Subscription = mongoose.model('Subscription', subscriptionSchema);
const PriceAlert = mongoose.model('PriceAlert', priceAlertSchema);

module.exports = {
  User,
  Trader,
  Trade,
  CopyTrade,
  Token,
  Tweet,
  Subscription,
  PriceAlert
};