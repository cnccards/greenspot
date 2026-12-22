// Live health counters for this server run. They reset when the server restarts, and the status page says so.
// For a long-term uptime record, an outside monitor must check /api/v1/status on a schedule.

function createUptime(now = () => Date.now()) {
  const startedAt = now();
  let requests = 0;
  let serverErrors = 0;
  let lastServerErrorAt = null;

  return {
    record(statusCode) {
      requests += 1;
      if (statusCode >= 500) { serverErrors += 1; lastServerErrorAt = new Date(now()).toISOString(); }
    },
    snapshot(extra = {}) {
      const seconds = Math.floor((now() - startedAt) / 1000);
      const errorRate = requests ? Math.round((serverErrors / requests) * 10000) / 100 : 0;
      return {
        status: serverErrors > 0 && errorRate >= 5 ? 'degraded' : 'ok',
        startedAt: new Date(startedAt).toISOString(),
        uptimeSeconds: seconds,
        requestsSinceStart: requests,
        serverErrorsSinceStart: serverErrors,
        serverErrorPercent: errorRate,
        lastServerErrorAt,
        note: 'Counted since this server last started. A restart resets these numbers.',
        ...extra,
      };
    },
  };
}

module.exports = { createUptime };

// A daily record kept in the database. A "minute up" is counted each minute the server is running,
// so a day with a sleep or outage shows fewer minutes. Outside monitors still give the true view;
// this is what the server itself can prove.
const KEEP_DAYS = 90;

function dayKey(ms) { return new Date(ms).toISOString().slice(0, 10); }

function createUptimeHistory(initial = {}, now = () => Date.now()) {
  const days = { ...initial };
  let lastMinute = null;

  function today() {
    const key = dayKey(now());
    if (!days[key]) days[key] = { minutesUp: 0, requests: 0, serverErrors: 0 };
    return days[key];
  }

  function prune() {
    const keys = Object.keys(days).sort();
    while (keys.length > KEEP_DAYS) delete days[keys.shift()];
  }

  return {
    beat() {
      const minute = Math.floor(now() / 60000);
      if (minute === lastMinute) return;
      lastMinute = minute;
      today().minutesUp += 1;
    },
    record(statusCode) {
      const d = today();
      d.requests += 1;
      if (statusCode >= 500) d.serverErrors += 1;
    },
    // Last `count` days, oldest first. Each day's uptime is minutes up out of 1440.
    lastDays(count = 30) {
      const out = [];
      const end = new Date(now());
      for (let i = count - 1; i >= 0; i -= 1) {
        const key = dayKey(end.getTime() - i * 86400000);
        const d = days[key] || { minutesUp: 0, requests: 0, serverErrors: 0 };
        out.push({ date: key, uptimePercent: Math.round((d.minutesUp / 1440) * 10000) / 100, requests: d.requests, serverErrors: d.serverErrors });
      }
      return out;
    },
    export() { prune(); return { ...days }; },
  };
}

module.exports.createUptimeHistory = createUptimeHistory;
