// 🦐 小虾米 Binance Trader - Frontend App v3 (Full Indicators + TP/SL)

// ===== State =====
let currentSymbol = 'BTCUSDT';
let currentTimeframe = '1h';
let chart = null;
let candleSeries = null;
let volumeSeries = null;
let volMaSeries = null;
let indicatorSeries = {};
let subCharts = {};
let subSeries = {};
let chartData = [];
let allTickers = [];
let alerts = JSON.parse(localStorage.getItem('xm_alerts') || '[]');
let apiKey = localStorage.getItem('xm_apiKey') || '';
let apiSecret = localStorage.getItem('xm_apiSecret') || '';
let ws = null;
let refreshTimers = {};

// ===== Helpers =====
async function api(path, options = {}) {
  const res = await fetch(path, options);
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || res.statusText); }
  return res.json();
}
async function authApi(path, extraBody = {}) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, secret: apiSecret, ...extraBody }) });
}
function formatSymbol(sym) { return { base: sym.replace(/USDT$/, ''), quote: 'USDT' }; }
function formatPrice(p) {
  if (p == null) return '--';
  if (p >= 1000) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (p >= 1) return p.toFixed(2);
  if (p >= 0.01) return p.toFixed(4);
  return p.toFixed(6);
}
function fmtTime(ts) {
  const d = new Date(ts);
  return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function getBaseAsset() { return currentSymbol.replace(/USDT$/, ''); }
const CHART_OPTS = { layout: { background: { color: '#0b0e11' }, textColor: '#848e9c', fontSize: 10 },
  grid: { vertLines: { color: '#1e2329' }, horzLines: { color: '#1e2329' } },
  crosshair: { mode: 0, vertLine: { color: '#5e6673', width: 1, style: 2 }, horzLine: { color: '#5e6673', width: 1, style: 2 } },
  rightPriceScale: { borderColor: '#2b3139' }, timeScale: { borderColor: '#2b3139', timeVisible: true, secondsVisible: false } };

// ===== Ticker List =====
async function loadTickers() {
  try { allTickers = await api('/api/ticker'); renderTickerList(); } catch (e) { console.error('Tickers:', e); }
}
function renderTickerList(filter = '') {
  const list = document.getElementById('tickerList');
  const filtered = filter ? allTickers.filter(t => t.symbol.toLowerCase().includes(filter.toLowerCase())) : allTickers;
  list.innerHTML = filtered.map(t => {
    const { base, quote } = formatSymbol(t.symbol);
    const cls = t.change >= 0 ? 'up' : 'down';
    const sign = t.change >= 0 ? '+' : '';
    return `<div class="ticker-item${t.symbol===currentSymbol?' active':''}" data-symbol="${t.symbol}">
      <span class="ticker-symbol">${base}<span class="quote">/${quote}</span></span>
      <span class="ticker-price">${formatPrice(t.price)}</span>
      <span class="ticker-change ${cls}">${sign}${t.change.toFixed(2)}%</span></div>`;
  }).join('');
  list.querySelectorAll('.ticker-item').forEach(el => el.addEventListener('click', () => selectSymbol(el.dataset.symbol)));
}
function selectSymbol(symbol) {
  currentSymbol = symbol;
  renderTickerList(document.getElementById('searchInput').value);
  loadChart(); loadOrderBook(); loadTrades(); updateSymbolHeader(); updateTradeButtons(); connectWS();
  if (apiKey) { loadHistory(); loadOCO(); }
}
function updateSymbolHeader() {
  const t = allTickers.find(t => t.symbol === currentSymbol);
  document.getElementById('symbolName').textContent = currentSymbol;
  if (t) {
    document.getElementById('symbolPrice').textContent = formatPrice(t.price);
    const el = document.getElementById('symbolChange');
    el.textContent = `${t.change>=0?'+':''}${t.change.toFixed(2)}%`;
    el.className = `symbol-change ${t.change>=0?'up':'down'}`;
  }
}
function updateTradeButtons() {
  const base = getBaseAsset();
  document.getElementById('btnBuy').textContent = `买入 ${base}`;
  document.getElementById('btnSell').textContent = `卖出 ${base}`;
  document.getElementById('buyAvail').textContent = '--';
  document.getElementById('sellAvail').textContent = '--';
}

// ===== Indicator Calculations =====
function calcSMA(data, period) {
  const r = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) continue;
    let s = 0; for (let j = i-period+1; j <= i; j++) s += data[j].close;
    r.push({ time: data[i].time, value: s / period });
  } return r;
}
function calcEMA(data, period) {
  const r = [], k = 2/(period+1);
  let ema = data[0].close;
  for (let i = 0; i < data.length; i++) {
    ema = i === 0 ? data[i].close : data[i].close*k + ema*(1-k);
    if (i >= period-1) r.push({ time: data[i].time, value: ema });
  } return r;
}
function calcBOLL(data, period=20, mult=2) {
  const u=[], m=[], l=[];
  for (let i = period-1; i < data.length; i++) {
    let s=0; for(let j=i-period+1;j<=i;j++) s+=data[j].close;
    const mean=s/period;
    let sq=0; for(let j=i-period+1;j<=i;j++) sq+=(data[j].close-mean)**2;
    const std=Math.sqrt(sq/period);
    m.push({time:data[i].time,value:mean});
    u.push({time:data[i].time,value:mean+mult*std});
    l.push({time:data[i].time,value:mean-mult*std});
  } return {upper:u, mid:m, lower:l};
}
function calcMACD(data, fast=12, slow=26, signal=9) {
  const kF=2/(fast+1), kS=2/(slow+1), kSig=2/(signal+1);
  let emaF=data[0].close, emaS=data[0].close, dea=0;
  const diffs=[], deas=[], hist=[];
  for (let i=0;i<data.length;i++) {
    emaF = i===0 ? data[i].close : data[i].close*kF+emaF*(1-kF);
    emaS = i===0 ? data[i].close : data[i].close*kS+emaS*(1-kS);
    if (i < slow-1) continue;
    const dif = emaF - emaS;
    dea = i===slow-1 ? dif : dif*kSig+dea*(1-kSig);
    const t = data[i].time;
    diffs.push({time:t, value:dif});
    deas.push({time:t, value:dea});
    hist.push({time:t, value:(dif-dea)*2, color: dif-dea>=0 ? 'rgba(14,203,129,0.6)' : 'rgba(246,70,93,0.6)'});
  }
  return {dif:diffs, dea:deas, hist};
}
function calcRSI(data, period=14) {
  const r=[];
  if (data.length < period+1) return r;
  let avgGain=0, avgLoss=0;
  for (let i=1;i<=period;i++) {
    const diff=data[i].close-data[i-1].close;
    if(diff>0) avgGain+=diff; else avgLoss+=Math.abs(diff);
  }
  avgGain/=period; avgLoss/=period;
  r.push({time:data[period].time, value: avgLoss===0 ? 100 : 100-100/(1+avgGain/avgLoss)});
  for (let i=period+1;i<data.length;i++) {
    const diff=data[i].close-data[i-1].close;
    avgGain = (avgGain*(period-1)+(diff>0?diff:0))/period;
    avgLoss = (avgLoss*(period-1)+(diff<0?Math.abs(diff):0))/period;
    r.push({time:data[i].time, value: avgLoss===0 ? 100 : 100-100/(1+avgGain/avgLoss)});
  } return r;
}
function calcKDJ(data, n=9, m1=3, m2=3) {
  const kArr=[], dArr=[], jArr=[];
  for (let i=n-1;i<data.length;i++) {
    let high=-Infinity, low=Infinity;
    for(let j=i-n+1;j<=i;j++) { high=Math.max(high,data[j].high); low=Math.min(low,data[j].low); }
    const rsv = high===low ? 50 : ((data[i].close-low)/(high-low))*100;
    const prevK = i===n-1 ? 50 : kArr[kArr.length-1].value;
    const prevD = i===n-1 ? 50 : dArr[dArr.length-1].value;
    const k = (prevK*(m1-1)+rsv)/m1;
    const d = (prevD*(m1-1)+k)/m1;
    const j = 3*k-2*d;
    const t=data[i].time;
    kArr.push({time:t,value:k}); dArr.push({time:t,value:d}); jArr.push({time:t,value:j});
  } return {k:kArr, d:dArr, j:jArr};
}
function calcATR(data, period=14) {
  const r=[];
  if (data.length < period+1) return r;
  let trSum=0;
  for (let i=1;i<=period;i++) {
    const tr=Math.max(data[i].high-data[i].low, Math.abs(data[i].high-data[i-1].close), Math.abs(data[i].low-data[i-1].close));
    trSum+=tr;
  }
  r.push({time:data[period].time, value:trSum/period});
  for (let i=period+1;i<data.length;i++) {
    const tr=Math.max(data[i].high-data[i].low, Math.abs(data[i].high-data[i-1].close), Math.abs(data[i].low-data[i-1].close));
    const prev=r[r.length-1].value;
    r.push({time:data[i].time, value:(prev*(period-1)+tr)/period});
  } return r;
}
function calcVolMA(data, periods=[5,10]) {
  return periods.map(p => {
    const r=[];
    for (let i=p-1;i<data.length;i++) {
      let s=0; for(let j=i-p+1;j<=i;j++) s+=data[j].volume;
      r.push({time:data[i].time, value:s/p});
    } return {period:p, data:r};
  });
}

// ===== Sub-pane Charts =====
function ensureSubChart(id) {
  if (subCharts[id]) return subCharts[id]);
  const container = document.getElementById(id);
  if (!container || container.offsetParent === null) return null;
  const c = LightweightCharts.createChart(container, {
    width: container.clientWidth, height: container.clientHeight || 120, ...CHART_OPTS,
    rightPriceScale: { borderColor: '#2b3139', scaleMargins: { top: 0.1, bottom: 0.1 } },
    timeScale: { visible: false },
  });
  const ro = new ResizeObserver(() => c.applyOptions({ width: container.clientWidth, height: container.clientHeight }));
  ro.observe(container);
  subCharts[id] = c;
  return c;
}

function applyIndicators(data) {
  // Clear main chart indicators
  Object.values(indicatorSeries).forEach(s => { try { chart.removeSeries(s); } catch(e){} });
  indicatorSeries = {};
  if (volMaSeries) { try { chart.removeSeries(volMaSeries.vol5); } catch(e){} try { chart.removeSeries(volMaSeries.vol10); } catch(e){} volMaSeries = null; }

  // MA
  if (document.getElementById('chkMA').checked) {
    indicatorSeries.ma7 = chart.addLineSeries({ color:'#f0b90b', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.ma25 = chart.addLineSeries({ color:'#1e90ff', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.ma99 = chart.addLineSeries({ color:'#e74c3c', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.ma7.setData(calcSMA(data,7));
    indicatorSeries.ma25.setData(calcSMA(data,25));
    indicatorSeries.ma99.setData(calcSMA(data,99));
  }
  // EMA
  if (document.getElementById('chkEMA').checked) {
    indicatorSeries.ema12 = chart.addLineSeries({ color:'#ff6b6b', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.ema26 = chart.addLineSeries({ color:'#48dbfb', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.ema12.setData(calcEMA(data,12));
    indicatorSeries.ema26.setData(calcEMA(data,26));
  }
  // BOLL
  if (document.getElementById('chkBOLL').checked) {
    const b = calcBOLL(data);
    indicatorSeries.bollMid = chart.addLineSeries({ color:'#a29bfe', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.bollUp = chart.addLineSeries({ color:'#a29bfe', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.bollLow = chart.addLineSeries({ color:'#a29bfe', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
    indicatorSeries.bollMid.setData(b.mid); indicatorSeries.bollUp.setData(b.upper); indicatorSeries.bollLow.setData(b.lower);
  }
  // Volume MA overlay
  if (document.getElementById('chkVOL').checked) {
    const vma = calcVolMA(data);
    volMaSeries = {};
    volMaSeries.vol5 = chart.addLineSeries({ color:'#f0b90b', lineWidth:1, priceScaleId:'', priceLineVisible:false, lastValueVisible:false });
    volMaSeries.vol10 = chart.addLineSeries({ color:'#1e90ff', lineWidth:1, priceScaleId:'', priceLineVisible:false, lastValueVisible:false });
    volMaSeries.vol5.priceScale().applyOptions({ scaleMargins: { top:0.85, bottom:0 } });
    volMaSeries.vol10.priceScale().applyOptions({ scaleMargins: { top:0.85, bottom:0 } });
    volMaSeries.vol5.setData(vma[0].data);
    volMaSeries.vol10.setData(vma[1].data);
  }
  // MACD sub-pane
  const paneMACD = document.getElementById('paneMACD');
  if (document.getElementById('chkMACD').checked) {
    paneMACD.style.display = 'flex';
    const c = ensureSubChart('chartMACD');
    if (c) {
      if (subSeries.macd) { Object.values(subSeries.macd).forEach(s => { try{c.removeSeries(s)}catch(e){} }); }
      const macd = calcMACD(data);
      const difLine = c.addLineSeries({ color:'#f0b90b', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
      const deaLine = c.addLineSeries({ color:'#1e90ff', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
      const histBar = c.addHistogramSeries({ priceLineVisible:false, lastValueVisible:false });
      difLine.setData(macd.dif); deaLine.setData(macd.dea); histBar.setData(macd.hist);
      subSeries.macd = { dif:difLine, dea:deaLine, hist:histBar };
      c.timeScale().applyOptions({ rightOffset:0 });
      c.timeScale().fitContent();
    }
  } else { paneMACD.style.display = 'none'; }

  // RSI sub-pane
  const paneRSI = document.getElementById('paneRSI');
  if (document.getElementById('chkRSI').checked) {
    paneRSI.style.display = 'flex';
    const c = ensureSubChart('chartRSI');
    if (c) {
      if (subSeries.rsi) { Object.values(subSeries.rsi).forEach(s => { try{c.removeSeries(s)}catch(e){} }); }
      const rsi = calcRSI(data);
      const rsiLine = c.addLineSeries({ color:'#a29bfe', lineWidth:1.5, priceLineVisible:false, lastValueVisible:false });
      rsiLine.setData(rsi);
      // Add 30/70 reference lines
      const rsi30 = c.addLineSeries({ color:'rgba(246,70,93,0.4)', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
      const rsi70 = c.addLineSeries({ color:'rgba(14,203,129,0.4)', lineWidth:1, lineStyle:2, priceLineVisible:false, lastValueVisible:false });
      if (rsi.length) {
        const t0=rsi[0].time, t1=rsi[rsi.length-1].time;
        rsi30.setData([{time:t0,value:30},{time:t1,value:30}]);
        rsi70.setData([{time:t0,value:70},{time:t1,value:70}]);
      }
      subSeries.rsi = { line:rsiLine, l30:rsi30, l70:rsi70 };
      c.timeScale().fitContent();
    }
  } else { paneRSI.style.display = 'none'; }

  // KDJ sub-pane
  const paneKDJ = document.getElementById('paneKDJ');
  if (document.getElementById('chkKDJ').checked) {
    paneKDJ.style.display = 'flex';
    const c = ensureSubChart('chartKDJ');
    if (c) {
      if (subSeries.kdj) { Object.values(subSeries.kdj).forEach(s => { try{c.removeSeries(s)}catch(e){} }); }
      const kdj = calcKDJ(data);
      const kLine = c.addLineSeries({ color:'#f0b90b', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
      const dLine = c.addLineSeries({ color:'#1e90ff', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
      const jLine = c.addLineSeries({ color:'#e74c3c', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
      kLine.setData(kdj.k); dLine.setData(kdj.d); jLine.setData(kdj.j);
      subSeries.kdj = { k:kLine, d:dLine, j:jLine };
      c.timeScale().fitContent();
    }
  } else { paneKDJ.style.display = 'none'; }

  // ATR sub-pane
  const paneATR = document.getElementById('paneATR');
  if (document.getElementById('chkATR').checked) {
    paneATR.style.display = 'flex';
    const c = ensureSubChart('chartATR');
    if (c) {
      if (subSeries.atr) { Object.values(subSeries.atr).forEach(s => { try{c.removeSeries(s)}catch(e){} }); }
      const atr = calcATR(data);
      const atrLine = c.addLineSeries({ color:'#f0b90b', lineWidth:1.5, priceLineVisible:false, lastValueVisible:false });
      atrLine.setData(atr);
      subSeries.atr = { line:atrLine };
      c.timeScale().fitContent();
    }
  } else { paneATR.style.display = 'none'; }

  // Recalc main chart height
  setTimeout(() => {
    if (chart) {
      const container = document.getElementById('chartContainer');
      chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
    }
  }, 100);
}

// ===== Chart =====
async function loadChart() {
  const container = document.getElementById('chartContainer');
  const loading = document.getElementById('chartLoading');
  loading.style.display = 'block';
  try {
    chartData = await api(`/api/klines?symbol=${currentSymbol}&interval=${currentTimeframe}&limit=500`);
    if (!chart) {
      chart = LightweightCharts.createChart(container, {
        width: container.clientWidth, height: container.clientHeight, ...CHART_OPTS,
        rightPriceScale: { borderColor: '#2b3139', scaleMargins: { top: 0.08, bottom: 0.2 } },
      });
      candleSeries = chart.addCandlestickSeries({ upColor:'#0ecb81', downColor:'#f6465d', borderUpColor:'#0ecb81', borderDownColor:'#f6465d', wickUpColor:'#0ecb81', wickDownColor:'#f6465d' });
      volumeSeries = chart.addHistogramSeries({ priceFormat:{type:'volume'}, priceScaleId:'' });
      volumeSeries.priceScale().applyOptions({ scaleMargins:{ top:0.85, bottom:0 } });
      const ro = new ResizeObserver(() => chart.applyOptions({ width:container.clientWidth, height:container.clientHeight }));
      ro.observe(container);
    }
    candleSeries.setData(chartData);
    volumeSeries.setData(chartData.map(d => ({ time:d.time, value:d.volume, color: d.close>=d.open ? 'rgba(14,203,129,0.3)' : 'rgba(246,70,93,0.3)' })));
    applyIndicators(chartData);
    loading.style.display = 'none';
  } catch (e) { console.error('Chart:', e); loading.textContent = '加载失败'; }
}

// ===== WebSocket =====
function connectWS() {
  if (ws) { ws.close(); ws = null; }
  const stream = `${currentSymbol.toLowerCase()}@kline_${currentTimeframe}`;
  ws = new WebSocket(`wss://stream.binance.me/ws/${stream}`);
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.e === 'kline') {
      const k = msg.k;
      const bar = { time:k.t/1000, open:parseFloat(k.o), high:parseFloat(k.h), low:parseFloat(k.l), close:parseFloat(k.c), volume:parseFloat(k.v) };
      candleSeries.update(bar);
      volumeSeries.update({ time:bar.time, value:bar.volume, color: bar.close>=bar.open ? 'rgba(14,203,129,0.3)' : 'rgba(246,70,93,0.3)' });
      document.getElementById('symbolPrice').textContent = formatPrice(bar.close);
      checkAlerts(currentSymbol, bar.close);
    }
  };
}

// ===== Order Book =====
async function loadOrderBook() {
  try { renderOrderBook(await api(`/api/depth?symbol=${currentSymbol}&limit=20`)); } catch(e) {}
}
function renderOrderBook({ bids, asks }) {
  const maxB = Math.max(...bids.map(b=>b.qty)), maxA = Math.max(...asks.map(a=>a.qty));
  document.getElementById('obBids').innerHTML = `<div class="ob-header"><span>价格(USDT)</span><span>数量</span><span>累计</span></div>${bids.map(b=>`<div class="ob-row"><div class="ob-bg" style="width:${(b.qty/maxB*100).toFixed(0)}%"></div><span class="price">${formatPrice(b.price)}</span><span>${b.qty.toFixed(4)}</span><span>${formatPrice(b.price*b.qty)}</span></div>`).join('')}`;
  document.getElementById('obAsks').innerHTML = `<div class="ob-header"><span>价格(USDT)</span><span>数量</span><span>累计</span></div>${asks.map(a=>`<div class="ob-row"><div class="ob-bg" style="width:${(a.qty/maxA*100).toFixed(0)}%"></div><span class="price">${formatPrice(a.price)}</span><span>${a.qty.toFixed(4)}</span><span>${formatPrice(a.price*a.qty)}</span></div>`).join('')}`;
}

// ===== Recent Trades =====
async function loadTrades() {
  try {
    const data = await api(`/api/trades?symbol=${currentSymbol}&limit=30`);
    document.getElementById('tradesList').innerHTML = `<div class="trades-header"><span>价格(USDT)</span><span>数量</span><span>时间</span></div>${data.map(t=>`<div class="trade-row ${t.isBuyerMaker?'sell':'buy'}"><span class="price">${formatPrice(t.price)}</span><span>${t.qty.toFixed(4)}</span><span class="time">${fmtTime(t.time)}</span></div>`).join('')}`;
  } catch(e) {}
}

// ===== Trading =====
async function executeOrder(side) {
  if (!apiKey||!apiSecret) { toast('请先配置 API Key','warning'); openModal('modalSettings'); return; }
  const type=document.getElementById(`${side}OrderType`).value;
  const price=parseFloat(document.getElementById(`${side}Price`).value);
  const qty=parseFloat(document.getElementById(`${side}Qty`).value);
  if (!qty||qty<=0) { toast('请输入有效数量','error'); return; }
  if (type==='LIMIT'&&(!price||price<=0)) { toast('请输入有效价格','error'); return; }
  if (!confirm(`${side==='buy'?'买入':'卖出'} ${qty} ${getBaseAsset()}？`)) return;
  try {
    const body={symbol:currentSymbol,side:side.toUpperCase(),type,quantity:qty};
    if (type==='LIMIT') body.price=price;
    const res=await api('/api/order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey,secret:apiSecret,...body})});
    toast(`✅ 订单提交成功 #${res.orderId}`,'success');
    loadOrderBook(); loadPositions();
  } catch(e) { toast(`❌ 下单失败: ${e.message}`,'error'); }
}

// ===== OCO 止盈止损 =====
async function executeOCO() {
  if (!apiKey||!apiSecret) { toast('请先配置 API Key','warning'); openModal('modalSettings'); return; }
  const side=document.getElementById('tpslSide').value;
  const qty=parseFloat(document.getElementById('tpslQty').value);
  const tpPrice=parseFloat(document.getElementById('tpslTpPrice').value);
  const slTrigger=parseFloat(document.getElementById('tpslSlTrigger').value);
  const slPrice=parseFloat(document.getElementById('tpslSlPrice').value);
  if (!qty||qty<=0) { toast('请输入数量','error'); return; }
  if (!tpPrice||tpPrice<=0) { toast('请输入止盈价','error'); return; }
  if (!slTrigger||slTrigger<=0) { toast('请输入止损触发价','error'); return; }
  if (!slPrice||slPrice<=0) { toast('请输入止损限价','error'); return; }
  if (!confirm(`提交 OCO 订单：${side} ${qty} ${getBaseAsset()}\n止盈: ${formatPrice(tpPrice)}\n止损触发: ${formatPrice(slTrigger)}\n止损限价: ${formatPrice(slPrice)}`)) return;
  try {
    const res=await api('/api/order/oco',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({apiKey,secret:apiSecret,symbol:currentSymbol,side,quantity:qty,
        price:tpPrice,stopPrice:slTrigger,stopLimitPrice:slPrice})});
    toast(`✅ OCO 订单提交成功 #${res.orderListId}`,'success');
    loadOCO();
  } catch(e) { toast(`❌ OCO 下单失败: ${e.message}`,'error'); }
}

async function loadOCO() {
  if (!apiKey||!apiSecret) return;
  try {
    const data = await authApi('/api/order/ocoList', { symbol: currentSymbol });
    const tbody = document.getElementById('ocoBody');
    if (!data.length) { tbody.innerHTML='<tr><td colspan="5" class="empty-msg">无活跃止盈止损单</td></tr>'; return; }
    tbody.innerHTML=data.map(o => {
      const tpOrder = o.orderReports?.find(r => r.type==='LIMIT_MAKER');
      const slOrder = o.orderReports?.find(r => r.type==='STOP_LOSS_LIMIT');
      return `<tr>
        <td class="${o.orderReports?.[0]?.side==='SELL'?'sell-cell':'buy-cell'}">${o.orderReports?.[0]?.side||'--'}</td>
        <td>${tpOrder?formatPrice(parseFloat(tpOrder.price)):'--'}</td>
        <td>${slOrder?formatPrice(parseFloat(slOrder.stopPrice)):'--'}</td>
        <td>${tpOrder?parseFloat(tpOrder.origQty):'--'}</td>
        <td><button class="alert-remove" onclick="cancelOCO(${o.orderListId})">✕</button></td>
      </tr>`;
    }).join('');
  } catch(e) { console.error('OCO:',e); }
}

async function cancelOCO(orderListId) {
  try {
    await api('/api/order/ocoCancel',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({apiKey,secret:apiSecret,symbol:currentSymbol,orderListId})});
    toast('✅ OCO 已取消','success');
    loadOCO();
  } catch(e) { toast(`❌ 取消失败: ${e.message}`,'error'); }
}

// ===== Positions =====
async function loadPositions() {
  if (!apiKey||!apiSecret) return;
  try {
    const data=await authApi('/api/account');
    const tbody=document.getElementById('positionsBody');
    if (!data.balances.length) { tbody.innerHTML='<tr><td colspan="4" class="empty-msg">无持仓</td></tr>'; return; }
    const prices={}; allTickers.forEach(t=>{prices[t.symbol.replace(/USDT$/,'')]=t.price;});
    const rows=data.balances.map(b=>{
      const total=b.free+b.locked, price=b.asset==='USDT'?1:(prices[b.asset]||0), value=total*price;
      if (value<1) return '';
      return `<tr><td><strong>${b.asset}</strong></td><td>${b.free.toFixed(6)}</td><td>${b.locked.toFixed(6)}</td><td>${formatPrice(value)}</td></tr>`;
    }).filter(Boolean);
    tbody.innerHTML=rows.length?rows.join(''):'<tr><td colspan="4" class="empty-msg">无有效持仓</td></tr>';
    const baseBal=data.balances.find(b=>b.asset===getBaseAsset());
    const usdtBal=data.balances.find(b=>b.asset==='USDT');
    document.getElementById('sellAvail').textContent=baseBal?`${baseBal.free.toFixed(6)} ${getBaseAsset()}`:`0 ${getBaseAsset()}`;
    document.getElementById('buyAvail').textContent=usdtBal?`${usdtBal.free.toFixed(2)} USDT`:'0 USDT';
  } catch(e) {}
}

// ===== History =====
async function loadHistory() {
  if (!apiKey||!apiSecret) return;
  try {
    const data=await authApi('/api/myTrades',{symbol:currentSymbol,limit:50});
    const tbody=document.getElementById('historyBody');
    if (!data.length) { tbody.innerHTML='<tr><td colspan="5" class="empty-msg">暂无成交记录</td></tr>'; return; }
    tbody.innerHTML=data.map(t=>`<tr><td class="${t.isBuyer?'buy-cell':'sell-cell'}">${t.isBuyer?'买入':'卖出'}</td><td>${formatPrice(t.price)}</td><td>${t.qty.toFixed(6)}</td><td>${formatPrice(t.quoteQty)}</td><td>${fmtTime(t.time)}</td></tr>`).join('');
  } catch(e) {}
}

// ===== Alerts =====
function checkAlerts(symbol, price) {
  alerts.forEach(a => {
    if (a.symbol!==symbol||a.triggered) return;
    if (a.condition==='above'&&price>=a.price) { toast(`🔔 ${symbol} 涨破 ${formatPrice(a.price)}！当前 ${formatPrice(price)}`,'warning'); a.triggered=true; }
    else if (a.condition==='below'&&price<=a.price) { toast(`🔔 ${symbol} 跌破 ${formatPrice(a.price)}！当前 ${formatPrice(price)}`,'warning'); a.triggered=true; }
  });
  alerts=alerts.filter(a=>!a.triggered); saveAlerts(); renderAlerts();
}
function saveAlerts() { localStorage.setItem('xm_alerts',JSON.stringify(alerts)); }
function renderAlerts() {
  const list=document.getElementById('alertList');
  if (!alerts.length) { list.innerHTML='<p class="empty-msg">暂无预警</p>'; return; }
  list.innerHTML=alerts.map((a,i)=>`<div class="alert-item"><div class="alert-info"><strong>${a.symbol}</strong><span class="alert-badge ${a.condition}">${a.condition==='above'?'↑涨破':'↓跌破'}</span><span>${formatPrice(a.price)}</span></div><button class="alert-remove" data-idx="${i}">✕</button></div>`).join('');
  list.querySelectorAll('.alert-remove').forEach(btn=>btn.addEventListener('click',()=>{alerts.splice(parseInt(btn.dataset.idx),1);saveAlerts();renderAlerts();}));
}
function addAlert() {
  const symbol=(document.getElementById('alertSymbol').value||currentSymbol).toUpperCase();
  const price=parseFloat(document.getElementById('alertPrice').value);
  const condition=document.getElementById('alertCondition').value;
  if (!price) { toast('请输入目标价格','error'); return; }
  alerts.push({symbol,price,condition,triggered:false}); saveAlerts(); renderAlerts();
  toast(`✅ 预警已添加: ${symbol} ${condition==='above'?'涨破':'跌破'} ${formatPrice(price)}`,'success');
  document.getElementById('alertPrice').value='';
}

// ===== Modals =====
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

// ===== Event Listeners =====

// Tab switching
document.getElementById('tabBar').addEventListener('click', e => {
  const tab=e.target.closest('.tab'); if(!tab) return;
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
  tab.classList.add('active');
  document.getElementById(`panel-${tab.dataset.tab}`).classList.add('active');
  if (tab.dataset.tab==='positions') loadPositions();
  if (tab.dataset.tab==='history') loadHistory();
  if (tab.dataset.tab==='tpsl') loadOCO();
});

// Timeframe
document.getElementById('timeframeGroup').addEventListener('click', e => {
  const btn=e.target.closest('.tf-btn'); if(!btn) return;
  document.querySelectorAll('.tf-btn').forEach(b=>b.dataset.active='false');
  btn.dataset.active='true'; currentTimeframe=btn.dataset.tf;
  loadChart(); connectWS();
});

// Search
document.getElementById('searchInput').addEventListener('input', e => renderTickerList(e.target.value));

// Indicator toggles
['chkMA','chkEMA','chkBOLL','chkVOL','chkMACD','chkRSI','chkKDJ','chkATR'].forEach(id => {
  document.getElementById(id).addEventListener('change', () => { if(chartData.length) applyIndicators(chartData); });
});

// Trade buttons
document.getElementById('btnBuy').addEventListener('click', () => executeOrder('buy'));
document.getElementById('btnSell').addEventListener('click', () => executeOrder('sell'));

// Order type toggle
['buy','sell'].forEach(side => {
  document.getElementById(`${side}OrderType`).addEventListener('change', e => {
    document.getElementById(`${side}PriceRow`).style.display = e.target.value==='MARKET' ? 'none' : 'flex';
  });
});

// Percentage buttons
document.querySelectorAll('.pct-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    if (!apiKey) return;
    const pct=parseInt(btn.dataset.pct)/100;
    const target=btn.dataset.target;
    const side=btn.dataset.side;
    try {
      const data=await authApi('/api/account');
      if (target==='tpsl') {
        const base=getBaseAsset();
        const bal=data.balances.find(b=>b.asset===base);
        if(bal) document.getElementById('tpslQty').value=(bal.free*pct).toFixed(6);
      } else if (side==='buy') {
        const usdt=data.balances.find(b=>b.asset==='USDT');
        if(!usdt) return;
        const avail=usdt.free*pct;
        const price=parseFloat(document.getElementById('buyPrice').value)||allTickers.find(t=>t.symbol===currentSymbol)?.price||0;
        if(price>0) document.getElementById('buyQty').value=(avail/price).toFixed(6);
      } else {
        const base=getBaseAsset();
        const bal=data.balances.find(b=>b.asset===base);
        if(!bal) return;
        document.getElementById('sellQty').value=(bal.free*pct).toFixed(6);
      }
    } catch(e) {}
  });
});

// TP/SL button
document.getElementById('btnTPSL').addEventListener('click', executeOCO);

// Settings modal
document.getElementById('btnSettings').addEventListener('click', () => {
  document.getElementById('apiKeyInput').value=apiKey;
  document.getElementById('secretKeyInput').value=apiSecret;
  document.getElementById('apiStatus').textContent='';
  openModal('modalSettings');
});
document.getElementById('closeSettings').addEventListener('click', () => closeModal('modalSettings'));
document.getElementById('btnSaveApi').addEventListener('click', () => {
  apiKey=document.getElementById('apiKeyInput').value.trim();
  apiSecret=document.getElementById('secretKeyInput').value.trim();
  localStorage.setItem('xm_apiKey',apiKey);
  localStorage.setItem('xm_apiSecret',apiSecret);
  if(apiKey) {
    document.getElementById('apiStatus').className='api-status success';
    document.getElementById('apiStatus').textContent='✅ API Key 已保存（本地存储）';
    loadPositions();
  }
});
document.getElementById('btnClearApi').addEventListener('click', () => {
  apiKey=''; apiSecret='';
  localStorage.removeItem('xm_apiKey'); localStorage.removeItem('xm_apiSecret');
  document.getElementById('apiKeyInput').value=''; document.getElementById('secretKeyInput').value='';
  document.getElementById('apiStatus').className='api-status';
  document.getElementById('apiStatus').textContent='已清除';
});

// Alerts modal
document.getElementById('btnAlerts').addEventListener('click', () => {
  document.getElementById('alertSymbol').value=currentSymbol; renderAlerts(); openModal('modalAlerts');
});
document.getElementById('closeAlerts').addEventListener('click', () => closeModal('modalAlerts'));
document.getElementById('btnAddAlert').addEventListener('click', addAlert);

// Modal close on overlay
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', e => { if(e.target===overlay) overlay.classList.remove('open'); });
});

// ===== Auto Refresh =====
function startAutoRefresh() {
  refreshTimers.tickers=setInterval(async()=>{await loadTickers();updateSymbolHeader();},10000);
  refreshTimers.depth=setInterval(loadOrderBook,3000);
  refreshTimers.trades=setInterval(loadTrades,5000);
}

// ===== Init =====
async function init() {
  await loadTickers(); updateSymbolHeader();
  await loadChart(); connectWS();
  await loadOrderBook(); await loadTrades();
  if(apiKey) { loadPositions(); loadHistory(); loadOCO(); }
  startAutoRefresh();
}
init();
