// Support response time. The promise is shown to stores and CS, and every issue is measured against it.
// Hours are calendar hours. The promise is a number Green Spot can change here.
const PROMISE_HOURS = 24;

const hoursBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 3600000;

// Hours from the store's question to the first reply from Green Spot CS. Null if CS has not replied yet.
function firstReplyHours(issue) {
  const reply = (issue.messages || []).find(m => m.by === 'Green Spot CS');
  return reply ? Math.round(hoursBetween(issue.createdAt, reply.at) * 10) / 10 : null;
}

// Summary for the CS page: how fast we reply, and what is past the promise right now.
function supportTimes(issues, now = new Date()) {
  const replied = issues.map(i => ({ id: i.id, storeId: i.storeId, status: i.status, hours: firstReplyHours(i), createdAt: i.createdAt }));
  const answered = replied.filter(r => r.hours !== null);
  const overdue = replied.filter(r => r.hours === null && hoursBetween(r.createdAt, now.toISOString()) > PROMISE_HOURS);
  const late = answered.filter(r => r.hours > PROMISE_HOURS);
  const average = answered.length ? Math.round((answered.reduce((s, r) => s + r.hours, 0) / answered.length) * 10) / 10 : null;
  return {
    promiseHours: PROMISE_HOURS,
    promiseText: `We reply to every store question within ${PROMISE_HOURS} hours.`,
    answered: answered.length,
    averageFirstReplyHours: average,
    repliedLate: late.length,
    waitingPastPromise: overdue.length,
    overdueIssueIds: overdue.map(r => r.id),
  };
}

module.exports = { PROMISE_HOURS, firstReplyHours, supportTimes };
