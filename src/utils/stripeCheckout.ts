import type Stripe from 'stripe';
import { env } from '../config/env';
import { getStripe } from '../config/stripe';

export interface ConsultationCheckoutParams {
  appointmentId: string;
  transactionId: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  patientEmail: string;
  consultationFee: number;
  consultationMode: string;
  slotDate: string;
  startTime: string;
  endTime: string;
}

export async function createConsultationCheckoutSession(
  params: ConsultationCheckoutParams,
): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  const metadata = {
    appointmentId: params.appointmentId,
    transactionId: params.transactionId,
    patientId: params.patientId,
    doctorId: params.doctorId,
  };
  const successSeparator = env.stripeSuccessUrl.includes('?') ? '&' : '?';
  const cancelSeparator = env.stripeCancelUrl.includes('?') ? '&' : '?';
  const successUrl = `${env.stripeSuccessUrl}${successSeparator}appointment_id=${params.appointmentId}`;
  const cancelUrl = `${env.stripeCancelUrl}${cancelSeparator}appointment_id=${params.appointmentId}`;

  return stripe.checkout.sessions.create({
    mode: 'payment',
    adaptive_pricing: { enabled: false },
    payment_method_types: ['card'],
    customer_email: params.patientEmail,
    client_reference_id: params.appointmentId,
    line_items: [
      {
        price_data: {
          currency: env.stripeCurrency,
          product_data: {
            name: `Consultation with ${params.doctorName}`,
            description: `${params.consultationMode} consultation on ${params.slotDate} from ${params.startTime} to ${params.endTime}`,
          },
          unit_amount: params.consultationFee,
        },
        quantity: 1,
      },
    ],
    metadata,
    payment_intent_data: { metadata },
    success_url: successUrl,
    cancel_url: cancelUrl,
  }, { idempotencyKey: `caresync_checkout_${params.transactionId}` });
}
