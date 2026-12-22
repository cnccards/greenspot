// Checks a Michigan receipt against the field rules in the stand-in.
// This is not Metrc and not the state sandbox. A live send still uses the store's own keys.
const { createStandIn } = require('../scripts/metrc-stand-in');
const { buildReceipt } = require('./state-tracking');

const LICENSE = 'AU-G-000001';
const TAG = '1A4060300000000000000001';

function sampleSale() {
  return {
    id: 1,
    sale: { date: '2026-12-22', lines: [{ sku: 'GEL-1', grams: 3.5, price: 8 }] },
  };
}

function runFormatCheck() {
  return new Promise((resolve, reject) => {
    const stand = createStandIn({ vendorKey: 'vendor', userKey: 'user', license: LICENSE });
    stand.server.listen(0, '127.0.0.1', async () => {
      try {
        const { port } = stand.server.address();
        const built = buildReceipt(sampleSale(), { license: LICENSE, tagFor: () => TAG });
        const started = performance.now();
        const res = await fetch(`http://127.0.0.1:${port}/sales/v2/receipts?licenseNumber=${encodeURIComponent(LICENSE)}`, {
          method: 'POST',
          headers: {
            Authorization: 'Basic ' + Buffer.from('vendor:user').toString('base64'),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(built.body),
        });
        const body = await res.json();
        const ms = Math.round(performance.now() - started);
        stand.server.close(() => resolve({
          accepted: res.ok === true && body.accepted === 1,
          status: res.status,
          ms,
          state: 'MI',
          endpoint: '/sales/v2/receipts',
          target: 'stand-in',
          live: false,
          receipt: built.body[0].ReceiptNumber,
          note: 'This checks that a Michigan receipt has the fields Metrc publishes. It is not the state sandbox. A real send still needs the store Metrc keys.',
        }));
      } catch (err) {
        stand.server.close(() => reject(err));
      }
    });
  });
}

module.exports = { runFormatCheck };
