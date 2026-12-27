// Labels on lots and specials describe the product, never what it does for a body.
// A tag that claims to cure, treat, prevent or relieve something is refused before it is saved.
const CLAIM = /\b(cures?|cured|curing|treats?|treated|treating|treatments?|heals?|healing|prevents?|prevention|relieves?|relief|therapy|therapeutic|anxiety|insomnia|depression|pain|medical|medicine|seizures?|nausea|inflammation)\b/i;

function claimProblem(text) {
  return CLAIM.test(String(text || ''))
    ? 'That label makes a medical claim. Describe the product instead, like "sedating hybrid" or "citrus", not what it treats.'
    : null;
}

// Tags: an array or a comma list. Up to eight, each under 40 characters, no duplicates, no claims.
function checkedTags(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  const tags = [...new Set(list.map(t => String(t || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40)).filter(Boolean))].slice(0, 8);
  for (const t of tags) {
    const problem = claimProblem(t);
    if (problem) return { error: problem };
  }
  return { tags };
}

module.exports = { claimProblem, checkedTags };
