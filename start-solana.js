#!/usr/bin/env node

/**
 * Solana Pump.fun Copy Trading Bot Startup Script
 * 
 * This script starts the Solana-based copy trading bot for Pump.fun tokens.
 * Make sure to set up your .env.solana file before running.
 */

const path = require('path');
const fs = require('fs');

// Check if .env.solana exists
const envPath = path.join(__dirname, '.env.solana');
if (!fs.existsSync(envPath)) {
  console.error('❌ .env.solana file not found!');
  console.log('📝 Please create .env.solana with the required environment variables:');
  console.log('   - MONGODB_URI');
  console.log('   - TELEGRAM_BOT_TOKEN');
  console.log('   - SOLANA_RPC_URL');
  console.log('   - PUMP_FUN_PROGRAM_ID');
  process.exit(1);
}

// Check for package-solana.json
const packagePath = path.join(__dirname, 'package-solana.json');
if (!fs.existsSync(packagePath)) {
  console.error('❌ package-solana.json file not found!');
  console.log('📦 Please make sure package-solana.json exists in the root directory.');
  process.exit(1);
}

console.log('🚀 Starting Solana Pump.fun Copy Trading Bot...');
console.log('📋 Environment file: .env.solana');
console.log('📦 Package file: package-solana.json');

// Start the bot
try {
  require('./src/index-solana');
} catch (error) {
  console.error('💥 Failed to start bot:', error);
  process.exit(1);
}