// Loyalty points system – earn on orders, redeem as discount.
// Inspired by Dutchie loyalty: points follow the customer across channels.

const POINTS_PER_DOLLAR = 1; // configurable later via settings

function earnPoints(orderTotal, multiplier = 1) {
  return Math.floor((Number(orderTotal) || 0) * POINTS_PER_DOLLAR * multiplier);
}

function redeemPoints(points, pointValue = 0.01) {
  // 100 points = $1 by default
  return Math.round(points * pointValue * 100) / 100;
}

function applyLoyaltyToOrder(customer, order) {
  if (!customer || !order) return { earned: 0, redeemed: 0 };
  const earned = earnPoints(order.total || 0, customer.tierMultiplier || 1);
  customer.points = (customer.points || 0) + earned;
  customer.lastEarned = earned;
  return { earned, redeemed: 0, newBalance: customer.points };
}

function canRedeem(customer, pointsToRedeem) {
  return (customer.points || 0) >= pointsToRedeem && pointsToRedeem > 0;
}

module.exports = { earnPoints, redeemPoints, applyLoyaltyToOrder, canRedeem, POINTS_PER_DOLLAR };
