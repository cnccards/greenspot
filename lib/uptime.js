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
