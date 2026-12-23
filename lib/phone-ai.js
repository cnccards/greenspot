// Phone answering. Built, but OFF by default. A store turns it on with the `phoneAi` feature (Green Spot sets it).
// No call is answered until a voice provider is connected: nothing in this file places or takes a call.
// Answers use only public store facts: name, address, deals, and products on the menu (no cost, no customer data).

function answer({ question = '', store = {}, menu = [], deals = [] } = {}) {
  const q = String(question).toLowerCase();
  const has = re => re.test(q);
  const name = store.name || 'the store';
  if (has(/address|where|location|directions/)) {
    return store.address ? `${name} is at ${store.address}.` : `${name}'s address is not set yet. Please ask the store.`;
  }
  if (has(/hour|open|close|closing/)) {
    return 'Store hours are not set in our system yet. Please call the store during business hours to confirm.';
  }
  if (has(/deal|special|promo|discount/)) {
    return deals.length ? `Current deals: ${deals.map(d => d.title).join('; ')}.` : 'There are no deals listed right now.';
  }
  if (has(/menu|have|product|flower|edible|vape|price|cost|stock/)) {
    if (!menu.length) return 'There are no products on the menu right now.';
    const list = menu.slice(0, 5).map(p => `${p.name} for $${Number(p.price).toFixed(2)}`);
    return `Some products we have: ${list.join(', ')}. The full menu is online.`;
  }
  return 'I can tell you about the address, deals, and products. For anything else, please ask the store.';
}

module.exports = { answer };
