// Customer groups for one store, as counts. Names are never returned here.
const DAY = 86400000;

function segments({ customers = [], now = new Date() } = {}) {
  const visited = c => (c.lastVisit ? new Date(c.lastVisit).getTime() : null);
  const within = (c, days) => visited(c) !== null && visited(c) >= now.getTime() - days * DAY;
  const lapsed = days => customers.filter(c => visited(c) !== null && visited(c) < now.getTime() - days * DAY).length;
  return {
    total: customers.length,
    activeLast30: customers.filter(c => within(c, 30)).length,
    lapsed30: lapsed(30),
    lapsed60: lapsed(60),
    neverVisited: customers.filter(c => visited(c) === null).length,
    marketingOptIn: customers.filter(c => c.marketingOptIn === true).length,
  };
}

module.exports = { segments };
