import Stripe from 'stripe';
import { env } from './env';
import { ApiError } from '../utils/ApiError';

let stripe: Stripe | null = null;

export function isStripeConfigured(): boolean {
  return Boolean(env.stripeSecretKey);
}

export function getStripe(): Stripe {
  if (!env.stripeSecretKey) {
    throw ApiError.serviceUnavailable(
      'PAYMENTS_NOT_CONFIGURED',
      'Stripe is not configured. Add STRIPE_SECRET_KEY to the server environment.',
    );
  }
  if (!stripe) {
    stripe = new Stripe(env.stripeSecretKey);
  }
  return stripe;
}
