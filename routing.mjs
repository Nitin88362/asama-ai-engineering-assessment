const terms = {
  food: ['food', 'delivery', 'deliveries', 'restaurant', 'restaurants', 'swiggy'],
  shopping: ['shopping', 'retail', 'commerce', 'flipkart', 'electronics'],
  payments: ['payment', 'payments', 'upi', 'wallet', 'phonepe'],
  cards: ['card', 'cards', 'credit', 'bank', 'hdfc'],
  automotive: ['automotive', 'vehicle', 'vehicles', 'motorcycle', 'motorcycles', 'bajaj'],
  promotion: ['offer', 'offers', 'discount', 'cashback', 'sale', 'promotion', 'promotions', 'off'],
};
const tokens = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

export function topics(text) {
  const words = tokens(text);
  return Object.entries(terms).filter(([, synonyms]) => synonyms.some(word => words.has(word))).map(([name]) => name);
}

export function cosine(a, b) {
  if (!a?.length || a.length !== b?.length) return 0;
  const dot = a.reduce((sum, value, index) => sum + value * b[index], 0);
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? Math.max(0, Math.min(1, dot / norm)) : 0;
}

export function scoreSubscription(post, subscription, postVector) {
  const postTopics = topics(post.body);
  const interestTopics = topics(subscription.interest + ' ' + subscription.topics.join(' '));
  const reasons = [];
  const shared = postTopics.filter(topic => topic !== 'promotion' && interestTopics.includes(topic));
  const commercePromotion = postTopics.includes('promotion') && postTopics.some(topic => ['food', 'shopping'].includes(topic));
  const partnership = commercePromotion && interestTopics.some(topic => ['payments', 'cards'].includes(topic));
  const interestWords = tokens(subscription.interest);
  const words = tokens(post.body);
  const overlap = [...interestWords].filter(word => words.has(word) && word.length > 3).length;
  const lexical = Math.min(1, overlap / Math.max(3, interestWords.size * 0.4));
  const semantic = cosine(postVector, subscription.vector);
  if (shared.length) reasons.push('Shared topics: ' + shared.join(', '));
  if (partnership) reasons.push('Merchant promotion can support a payment or card partnership');
  if (semantic >= 0.55) reasons.push('Semantic interest similarity');
  const relation = shared.length ? 0.76 : partnership ? 0.8 : 0;
  const score = Math.min(1, Math.max(relation, semantic * 0.78 + lexical * 0.22));
  return { score: Number(score.toFixed(4)), reasons, semantic: Number(semantic.toFixed(4)), lexical };
}
