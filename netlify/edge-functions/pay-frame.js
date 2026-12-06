/** Force digigifts pay page to be frameable by Relay (overrides sticky UI/static DENY headers). */
const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://cdn.razorpay.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src 'self' data: https://cdn.razorpay.com; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors https://relay.devkartikey.com https://digigifts.pro http://127.0.0.1:8888 http://localhost:8888; base-uri 'self'";

export default async (request, context) => {
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.delete("X-Frame-Options");
  headers.set("Content-Security-Policy", CSP);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
