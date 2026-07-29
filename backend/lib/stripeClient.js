// lib/stripeClient.js
const Stripe = require("stripe");

// Constructing Stripe with an empty key throws immediately, which would
// crash the whole server before Stripe is configured — stay null until
// it's set.
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

module.exports = stripe;
