// Times the sample product and sales files that ship with the app.
// It does not read a customer export and it does not save anything.
const fs = require('fs');
const path = require('path');
const { checkImport } = require('./inventory-import');
const { salesFromCsv } = require('./migrate');

function timeSample() {
  const products = fs.readFileSync(path.join(__dirname, '../samples/products.csv'), 'utf8');
  const sales = fs.readFileSync(path.join(__dirname, '../samples/sales.csv'), 'utf8');
  const started = performance.now();
  const checked = checkImport(products);
  const hist = salesFromCsv(sales);
  const ms = Math.round(performance.now() - started);
  return {
    sample: true,
    customerStore: false,
    ms,
    products: checked.summary,
    sales: { imported: hist.rows.length, problems: hist.problems.length },
    note: 'This times the sample files shipped with Green Spot. It is not a customer store.',
  };
}

module.exports = { timeSample };
