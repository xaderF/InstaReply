import type { KnowledgeCategory } from "@prisma/client";

/**
 * A retrieval eval set: a leather-goods shop's knowledge base (too big to fit the prompt
 * budget whole) and customer questions, each labelled with the fact(s) that answer it.
 * Questions are phrased the way people DM: casual, misspelling-free but not keyword-perfect.
 */
export type EvalFact = { key: string; title: string; content: string; category: KnowledgeCategory };
export type EvalQuestion = { text: string; answers: string[] };

export const EVAL_FACTS: EvalFact[] = [
  {
    key: "tote_price",
    title: "Large tote price",
    content: "$85 CAD. Full-grain leather, fits a 15-inch laptop.",
    category: "PRICING"
  },
  {
    key: "crossbody_price",
    title: "Small crossbody price",
    content: "$55 CAD. Comes in black, tan and olive.",
    category: "PRICING"
  },
  {
    key: "wallet_price",
    title: "Card wallet price",
    content: "$28 CAD. Holds 6 cards and folded bills.",
    category: "PRICING"
  },
  {
    key: "backpack_price",
    title: "Roll-top backpack price",
    content: "$140 CAD. 20 litres, waxed canvas with leather straps.",
    category: "PRICING"
  },
  {
    key: "belt_price",
    title: "Belt price",
    content: "$45 CAD. Solid brass buckle; sizes 28 to 44.",
    category: "PRICING"
  },
  {
    key: "keychain_price",
    title: "Keychain price",
    content: "$12 CAD, or free with any order over $100.",
    category: "PRICING"
  },
  {
    key: "wholesale",
    title: "Wholesale and bulk orders",
    content:
      "Stores ordering 20 or more units get 30% off. Email wholesale@example.com with quantities.",
    category: "PRICING"
  },
  {
    key: "gift_cards",
    title: "Gift cards",
    content: "Digital gift cards from $25 to $500, delivered by email instantly.",
    category: "PRICING"
  },
  {
    key: "discounts",
    title: "Student discount",
    content: "15% off with a valid student ID, verified at checkout.",
    category: "PRICING"
  },
  {
    key: "ship_canada",
    title: "Shipping in Canada",
    content: "Free over $100, otherwise $8 flat. Arrives in 3-5 business days.",
    category: "SHIPPING"
  },
  {
    key: "ship_us",
    title: "Shipping to the US",
    content: "$15 flat, 5-8 business days. Duties are included.",
    category: "SHIPPING"
  },
  {
    key: "ship_international",
    title: "International shipping",
    content: "Europe, UK and Australia: $30, 7-14 business days. Duties paid by the customer.",
    category: "SHIPPING"
  },
  {
    key: "tracking",
    title: "Order tracking",
    content: "A tracking link is emailed when the order ships, usually within 2 days.",
    category: "SHIPPING"
  },
  {
    key: "express",
    title: "Express delivery",
    content: "Next-day delivery in Montreal and Toronto for $20 if ordered before noon.",
    category: "SHIPPING"
  },
  {
    key: "pickup",
    title: "Local pickup",
    content: "Free pickup at the Montreal studio, Mile End, once we confirm it's ready.",
    category: "SHIPPING"
  },
  {
    key: "returns",
    title: "Returns",
    content:
      "Unused items can be returned within 30 days for a full refund. Return shipping is free in Canada.",
    category: "POLICY"
  },
  {
    key: "exchanges",
    title: "Exchanges",
    content: "Swap colour or size within 30 days; we cover shipping both ways.",
    category: "POLICY"
  },
  {
    key: "repairs",
    title: "Repairs and warranty",
    content:
      "Stitching and hardware are covered for one year. Send photos by DM to start a repair.",
    category: "POLICY"
  },
  {
    key: "damaged",
    title: "Damaged or wrong item",
    content: "Send a photo within 7 days of delivery and we'll send a replacement right away.",
    category: "POLICY"
  },
  {
    key: "cancel",
    title: "Cancelling an order",
    content: "Orders can be cancelled for a full refund until they ship.",
    category: "POLICY"
  },
  {
    key: "payment",
    title: "Payment methods",
    content:
      "Visa, Mastercard, Amex, PayPal, Apple Pay and Shop Pay. Afterpay for orders over $50.",
    category: "POLICY"
  },
  {
    key: "privacy",
    title: "Privacy",
    content: "We never sell customer data; it's used only to fulfil orders.",
    category: "POLICY"
  },
  {
    key: "hours",
    title: "Studio hours",
    content: "Wednesday to Saturday, 11am to 6pm. Closed Sunday to Tuesday.",
    category: "HOURS"
  },
  {
    key: "holidays",
    title: "Holiday schedule",
    content: "Closed December 24 to January 2. Orders placed then ship January 3.",
    category: "HOURS"
  },
  {
    key: "reply_time",
    title: "Response time",
    content: "We answer messages within one business day.",
    category: "HOURS"
  },
  {
    key: "materials",
    title: "Materials",
    content:
      "Vegetable-tanned full-grain leather from a family tannery in Quebec. No chrome tanning.",
    category: "FAQ"
  },
  {
    key: "care",
    title: "Leather care",
    content:
      "Wipe with a damp cloth. Condition every 6 months with beeswax balm. Keep out of heavy rain.",
    category: "FAQ"
  },
  {
    key: "custom",
    title: "Custom colours and monogramming",
    content: "Initials embossed for $10. Custom colours on orders of 10 or more.",
    category: "FAQ"
  },
  {
    key: "vegan",
    title: "Vegan options",
    content: "The waxed canvas tote is our only leather-free bag.",
    category: "FAQ"
  },
  {
    key: "restock",
    title: "Restocks",
    content: "Sold-out items restock every 4-6 weeks. Join the waitlist on the product page.",
    category: "FAQ"
  },
  {
    key: "sizes",
    title: "Bag dimensions",
    content: "Large tote 40 x 35 x 12 cm. Crossbody 22 x 16 x 6 cm. Backpack 45 x 30 x 14 cm.",
    category: "FAQ"
  },
  {
    key: "handmade",
    title: "Who makes the bags",
    content: "Every piece is cut and stitched by hand by our team of four in Montreal.",
    category: "FAQ"
  },
  {
    key: "colours",
    title: "Colours",
    content: "Most styles come in black, tan, cognac and olive.",
    category: "FAQ"
  },
  {
    key: "stockists",
    title: "Stores that carry us",
    content: "Find us at Simons in Montreal and Quebec City, and at Province in Toronto.",
    category: "OTHER"
  },
  {
    key: "collabs",
    title: "Collaborations",
    content: "We work with creators and small brands. Pitch us at hello@example.com.",
    category: "OTHER"
  },
  {
    key: "jobs",
    title: "Jobs",
    content: "We hire apprentice leatherworkers each spring. Watch our stories for openings.",
    category: "OTHER"
  }
];

export const EVAL_QUESTIONS: EvalQuestion[] = [
  { text: "how much is the large tote?", answers: ["tote_price"] },
  { text: "What does the crossbody cost", answers: ["crossbody_price"] },
  { text: "price of the backpack?", answers: ["backpack_price"] },
  { text: "do you sell belts and how much", answers: ["belt_price"] },
  { text: "I run a boutique, can I order 40 bags at a wholesale rate?", answers: ["wholesale"] },
  { text: "do you have gift cards", answers: ["gift_cards"] },
  { text: "any discount for students?", answers: ["discounts"] },
  { text: "Do you ship to Canada and how long does it take?", answers: ["ship_canada"] },
  { text: "how much is shipping to the US", answers: ["ship_us"] },
  { text: "Can you ship to the UK?", answers: ["ship_international"] },
  { text: "Where's my order? Is there a tracking number?", answers: ["tracking"] },
  { text: "I need it tomorrow in Toronto, is express delivery possible?", answers: ["express"] },
  { text: "can I pick it up from your studio instead", answers: ["pickup"] },
  { text: "I want to return my bag, how do returns work?", answers: ["returns"] },
  { text: "can I exchange the tan one for black", answers: ["exchanges"] },
  { text: "the strap stitching came loose, do you do repairs?", answers: ["repairs"] },
  { text: "My bag arrived damaged", answers: ["damaged"] },
  { text: "I'd like to cancel my order", answers: ["cancel"] },
  { text: "do you take paypal or apple pay?", answers: ["payment"] },
  { text: "what are your hours on saturday", answers: ["hours"] },
  { text: "are you open over the holidays?", answers: ["holidays"] },
  { text: "Is it real leather? What kind?", answers: ["materials"] },
  { text: "how should I care for the leather", answers: ["care"] },
  { text: "can you add my initials? monogramming?", answers: ["custom"] },
  { text: "do you have anything vegan, without leather", answers: ["vegan"] },
  {
    text: "the olive crossbody is sold out, when will you restock?",
    answers: ["restock", "crossbody_price"]
  },
  {
    text: "what are the dimensions of the tote, will a laptop fit?",
    answers: ["sizes", "tote_price"]
  },
  { text: "Who makes your bags? Are they handmade?", answers: ["handmade"] },
  { text: "what colours does the wallet come in", answers: ["colours", "wallet_price"] },
  {
    text: "is there a store in Montreal that carries your stuff",
    answers: ["stockists", "pickup"]
  },
  { text: "are you hiring?", answers: ["jobs"] },
  { text: "free keychain?", answers: ["keychain_price"] }
];

/** Recall@k: share of questions where at least one answering fact is in the top k. */
export function recallAtK(ranked: string[][], questions: EvalQuestion[], k: number): number {
  const hits = questions.filter((q, i) =>
    ranked[i].slice(0, k).some((key) => q.answers.includes(key))
  );
  return hits.length / questions.length;
}

/** Mean reciprocal rank of the first answering fact (0 when none is found). */
export function meanReciprocalRank(ranked: string[][], questions: EvalQuestion[]): number {
  const total = questions.reduce((sum, q, i) => {
    const position = ranked[i].findIndex((key) => q.answers.includes(key));
    return sum + (position === -1 ? 0 : 1 / (position + 1));
  }, 0);
  return total / questions.length;
}
