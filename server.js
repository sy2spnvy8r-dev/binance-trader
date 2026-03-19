const express = require('express');
const https = require('https');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = 3000;
const BINANCE_API = 'https://api.binance.me';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ===== Binance API Fetch =====
function binanceFetch(endpoint, options = {}) {
  return new Promise((resolve, reject) => {
    const url = `${BINANCE_API}${endpoint}`;
    const headers = { 'User-Agent': 'BinanceTrader/1.0' };
    if (options.apiKey) headers['X-MBX-APIKEY'] = options.apiKey;

    https.get(url, { headers }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`Parse error: ${data.slice(0, 200)}`)); }
      });
    }).on('error', reject);
  });
}

function binancePost(endpoint, body, apiKey, secret) {
  return new Promise((resolve, reject) => {
    const timestamp = Date.now();
    const params = new URLSearchParams({ ...body, timestamp });
    const query = params.toString();
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const fullPath = `${endpoint}?${query}&signature=${signature}`;

    const options = {
      hostname: 'api.binance.me',
      path: fullPath,
      method: 'POST',
      headers: {
        'X-MBX-APIKEY': apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(data)); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function binanceDelete(endpoint, params, apiKey, secret) {
  return new Promise((resolve, reject) => {
    const timestamp = Date.now();
    const allParams = new URLSearchParams({ ...params, timestamp });
    const query = allParams.toString();
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const fullPath = `${endpoint}?${query}&signature=${signature}`;

    const options = {
      hostname: 'api.binance.me',
      path: fullPath,
      method: 'DELETE',
      headers: { 'X-MBX-APIKEY': apiKey },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(data)); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ===== Public API Routes =====

// K线
app.get('/api/klines', async (req, res) => {
  try {
    const { symbol = 'BTCUSDT', interval = '1h', limit = 500 } = req.query;
    const data = await binanceFetch(`/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
    res.json(data.map(k => ({
      time: k[0] / 1000, open: parseFloat(k[1]), high: parseFloat(k[2]),
      low: parseFloat(k[3]), close: parseFloat(k[4]), volume: parseFloat(k[5]),
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 24h 行情
app.get('/api/ticker', async (req, res) => {
  try {
    const data = await binanceFetch('/api/v3/ticker/24hr');
    res.json(data
      .filter(t => t.symbol.endsWith('USDT'))
      .sort((a, b) => parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume))
      .slice(0, 50)
      .map(t => ({
        symbol: t.symbol, price: parseFloat(t.lastPrice),
        change: parseFloat(t.priceChangePercent), high: parseFloat(t.highPrice),
        low: parseFloat(t.lowPrice), volume: parseFloat(t.volume),
        quoteVolume: parseFloat(t.quoteVolume),
      })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 深度
app.get('/api/depth', async (req, res) => {
  try {
    const { symbol = 'BTCUSDT', limit = 20 } = req.query;
    const data = await binanceFetch(`/api/v3/depth?symbol=${symbol}&limit=${limit}`);
    res.json({
      bids: data.bids.map(b => ({ price: parseFloat(b[0]), qty: parseFloat(b[1]) })),
      asks: data.asks.map(a => ({ price: parseFloat(a[0]), qty: parseFloat(a[1]) })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 最近成交
app.get('/api/trades', async (req, res) => {
  try {
    const { symbol = 'BTCUSDT', limit = 30 } = req.query;
    const data = await binanceFetch(`/api/v3/trades?symbol=${symbol}&limit=${limit}`);
    res.json(data.map(t => ({
      price: parseFloat(t.price), qty: parseFloat(t.qty),
      time: t.time, isBuyerMaker: t.isBuyerMaker,
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 交易对
app.get('/api/exchangeInfo', async (req, res) => {
  try {
    const data = await binanceFetch('/api/v3/exchangeInfo');
    res.json(data.symbols
      .filter(s => s.quoteAsset === 'USDT' && s.status === 'TRADING')
      .map(s => ({
        symbol: s.symbol, baseAsset: s.baseAsset, quoteAsset: s.quoteAsset,
        filters: s.filters,
      })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ===== Authenticated API Routes =====

// 账户余额
app.post('/api/account', async (req, res) => {
  try {
    const { apiKey, secret } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const data = await binanceFetch(`/api/v3/account?${query}&signature=${signature}`, { apiKey });
    res.json({
      balances: data.balances
        .filter(b => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0)
        .map(b => ({
          asset: b.asset,
          free: parseFloat(b.free),
          locked: parseFloat(b.locked),
        })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 下单
app.post('/api/order', async (req, res) => {
  try {
    const { apiKey, secret, symbol, side, type, quantity, price, timeInForce } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });

    const body = { symbol, side, type, quantity: String(quantity) };
    if (type === 'LIMIT') {
      body.price = String(price);
      body.timeInForce = timeInForce || 'GTC';
    }

    const data = await binancePost('/api/v3/order', body, apiKey, secret);
    res.json({
      orderId: data.orderId, symbol: data.symbol, side: data.side,
      type: data.type, price: parseFloat(data.price || 0),
      origQty: parseFloat(data.origQty), status: data.status,
      transactTime: data.transactTime,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 撤单
app.post('/api/order/cancel', async (req, res) => {
  try {
    const { apiKey, secret, symbol, orderId } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const data = await binanceDelete('/api/v3/order', { symbol, orderId }, apiKey, secret);
    res.json({ status: 'cancelled', orderId: data.orderId, symbol: data.symbol });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 当前挂单
app.post('/api/openOrders', async (req, res) => {
  try {
    const { apiKey, secret, symbol } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const timestamp = Date.now();
    let query = `timestamp=${timestamp}`;
    if (symbol) query = `symbol=${symbol}&${query}`;
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const data = await binanceFetch(`/api/v3/openOrders?${query}&signature=${signature}`, { apiKey });
    res.json(data.map(o => ({
      orderId: o.orderId, symbol: o.symbol, side: o.side, type: o.type,
      price: parseFloat(o.price), origQty: parseFloat(o.origQty),
      executedQty: parseFloat(o.executedQty), status: o.status,
      time: o.updateTime,
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 历史成交
app.post('/api/myTrades', async (req, res) => {
  try {
    const { apiKey, secret, symbol, limit = 50 } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const timestamp = Date.now();
    const query = `symbol=${symbol}&limit=${limit}&timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const data = await binanceFetch(`/api/v3/myTrades?${query}&signature=${signature}`, { apiKey });
    res.json(data.map(t => ({
      id: t.id, price: parseFloat(t.price), qty: parseFloat(t.qty),
      quoteQty: parseFloat(t.quoteQty), time: t.time,
      isBuyer: t.isBuyer, isMaker: t.isMaker,
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// OCO 止盈止损单
app.post('/api/order/oco', async (req, res) => {
  try {
    const { apiKey, secret, symbol, side, quantity, stopPrice, stopLimitPrice, price, stopLimitTimeInForce } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });

    const body = {
      symbol, side, quantity: String(quantity),
      price: String(price),
      stopPrice: String(stopPrice),
      stopLimitPrice: String(stopLimitPrice),
      stopLimitTimeInForce: stopLimitTimeInForce || 'GTC',
    };

    const timestamp = Date.now();
    const params = new URLSearchParams({ ...body, timestamp });
    const query = params.toString();
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const fullPath = `/api/v3/order/oco?${query}&signature=${signature}`;

    const options = {
      hostname: 'api.binance.me',
      path: fullPath,
      method: 'POST',
      headers: {
        'X-MBX-APIKEY': apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    };

    const httpsReq = https.request(options, (httpsRes) => {
      let data = '';
      httpsRes.on('data', chunk => data += chunk);
      httpsRes.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.code) return res.status(400).json({ error: parsed.msg || 'OCO order failed' });
          res.json({
            orderListId: parsed.orderListId,
            symbol: parsed.symbol,
            orders: parsed.orders?.map(o => ({
              orderId: o.orderId, side: o.side, type: o.type,
              price: parseFloat(o.price || 0), stopPrice: parseFloat(o.stopPrice || 0),
              origQty: parseFloat(o.origQty), status: o.status,
            })),
            status: 'OCO placed',
          });
        } catch (e) { res.status(500).json({ error: data }); }
      });
    });
    httpsReq.on('error', (e) => res.status(500).json({ error: e.message }));
    httpsReq.end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// OCO 列表
app.post('/api/order/ocoList', async (req, res) => {
  try {
    const { apiKey, secret, symbol } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const timestamp = Date.now();
    let query = `timestamp=${timestamp}`;
    if (symbol) query = `symbol=${symbol}&${query}`;
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const data = await binanceFetch(`/api/v3/openOrderList?${query}&signature=${signature}`, { apiKey });
    res.json(Array.isArray(data) ? data : []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// 撤销 OCO
app.post('/api/order/ocoCancel', async (req, res) => {
  try {
    const { apiKey, secret, symbol, orderListId, listClientOrderId } = req.body;
    if (!apiKey || !secret) return res.status(400).json({ error: '需要 API Key 和 Secret' });
    const timestamp = Date.now();
    let query = `symbol=${symbol}&timestamp=${timestamp}`;
    if (orderListId) query = `orderListId=${orderListId}&${query}`;
    else if (listClientOrderId) query = `listClientOrderId=${listClientOrderId}&${query}`;
    const signature = crypto.createHmac('sha256', secret).update(query).digest('hex');
    const fullPath = `/api/v3/orderList?${query}&signature=${signature}`;
    const options = {
      hostname: 'api.binance.me', path: fullPath, method: 'DELETE',
      headers: { 'X-MBX-APIKEY': apiKey },
    };
    const httpsReq = https.request(options, (httpsRes) => {
      let data = '';
      httpsRes.on('data', chunk => data += chunk);
      httpsRes.on('end', () => {
        try { res.json(JSON.parse(data)); }
        catch (e) { res.status(500).json({ error: data }); }
      });
    });
    httpsReq.on('error', (e) => res.status(500).json({ error: e.message }));
    httpsReq.end();
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.listen(PORT, () => {
  console.log(`🦐 小虾米 Binance Trading Dashboard running at http://localhost:${PORT}`);
});
