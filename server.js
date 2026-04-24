const express = require('express');
const { IBApi, EventName, ErrorCode, Contract, Order, OrderAction, OrderType, SecType, TimeInForce } = require('@stoqey/ib');

const app = express();
app.use(express.json());

const IBKR_HOST = process.env.IBKR_HOST || 'localhost';
const IBKR_PORT = parseInt(process.env.IBKR_PORT || '4001');
const CLIENT_ID  = parseInt(process.env.CLIENT_ID || '1');

let ib = null;
let connected = false;
let nextOrderId = null;

function connect() {
  ib = new IBApi({ host: IBKR_HOST, port: IBKR_PORT, clientId: CLIENT_ID });

  ib.on(EventName.connected, () => {
    connected = true;
    console.log('Conectado a IB Gateway ' + IBKR_HOST + ':' + IBKR_PORT);
    ib.reqIds(1);
  });

  ib.on(EventName.nextValidId, (orderId) => {
    nextOrderId = orderId;
    console.log('Next order ID:', orderId);
  });

  ib.on(EventName.error, (err, code, reqId) => {
    console.error('IB Error [' + code + '] reqId=' + reqId + ':', err.message || err);
    if (code === ErrorCode.CONNECT_FAIL || code === 502 || code === 504) {
      connected = false;
      console.log('Reconectando en 10s...');
      setTimeout(connect, 10000);
    }
  });

  ib.on(EventName.disconnected, () => {
    connected = false;
    console.log('Desconectado. Reconectando en 10s...');
    setTimeout(connect, 10000);
  });

  ib.on(EventName.orderStatus, (orderId, status, filled, remaining, avgFillPrice) => {
    console.log('Orden ' + orderId + ' -> ' + status + ' | filled=' + filled + ' @ ' + avgFillPrice);
  });

  try { ib.connect(); } catch(e) { console.error('Error al conectar:', e.message); }
}

connect();

app.get('/health', (req, res) => {
  res.json({
    status: connected ? 'connected' : 'disconnected',
    nextOrderId,
    host: IBKR_HOST,
    port: IBKR_PORT
  });
});

app.post('/order', (req, res) => {
  if (!connected) return res.status(503).json({ error: 'No conectado a IB Gateway' });
  if (nextOrderId === null) return res.status(503).json({ error: 'Sin order ID disponible' });

  const { ticker, action, quantity, orderType = 'MKT', exchange = 'SMART', currency = 'USD' } = req.body;

  if (!ticker) return res.status(400).json({ error: 'ticker requerido' });
  if (!action || !['BUY','SELL'].includes(action.toUpperCase())) return res.status(400).json({ error: 'action debe ser BUY o SELL' });
  if (!quantity || quantity < 1) return res.status(400).json({ error: 'quantity debe ser >= 1' });

  const contract = new Contract();
  contract.symbol   = ticker.toUpperCase();
  contract.secType  = SecType.STK;
  contract.exchange = exchange;
  contract.currency = currency;

  const order = new Order();
  order.action      = action.toUpperCase() === 'BUY' ? OrderAction.BUY : OrderAction.SELL;
  order.orderType   = OrderType.MKT;
  order.totalQuantity = parseInt(quantity);
  order.tif         = TimeInForce.DAY;
  order.transmit    = true;

  const orderId = nextOrderId++;
  ib.reqIds(1);

  try {
    ib.placeOrder(orderId, contract, order);
    console.log('Orden enviada: ' + order.action + ' ' + quantity + 'x ' + ticker + ' ID=' + orderId);
    res.json({ success: true, orderId, ticker, action: order.action, quantity, orderType: 'MKT' });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/positions', (req, res) => {
  if (!connected) return res.status(503).json({ error: 'No conectado' });
  const positions = [];
  ib.once(EventName.positionEnd, () => res.json({ positions }));
  ib.on(EventName.position, (account, contract, pos, avgCost) => {
    positions.push({ ticker: contract.symbol, quantity: pos, avgCost });
  });
  ib.reqPositions();
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, '0.0.0.0', () => console.log('IBKR Service corriendo en puerto ' + PORT));
