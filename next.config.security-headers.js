/**
 * Security headers — apne next.config.js me MERGE karo (replace mat karo).
 *
 * Aaj live site par sirf HSTS milta hai; X-Frame-Options / nosniff / Referrer-Policy /
 * CSP nahi hain, aur HTML par `access-control-allow-origin: *` aa raha hai.
 *
 * Agar tumhara next.config.js pehle se `headers()` use karta hai to dono arrays
 * concat kar dena:  return [...puraneRules, { source: '/(.*)', headers: securityHeaders }];
 */

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' }, // clickjacking
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
  // private personal app -> search engines se chhupao
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  {
    // NOTE: agar app kisi external CDN/font/image/AI API ko browser se call karta hai
    // (doubt-solver, AI quiz etc.) to us domain ko niche wali line me add karo, warna wo block ho jaayega.
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'", // Next.js ko inline/eval chahiye
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.supabase.co https://*.vercel.app", // + apne AI API domains
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; '),
  },
];

/** next.config.js me add karne wala block */
module.exports = {
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
};

/* ------------------------------------------------------------------ *
 * `access-control-allow-origin: *` kahan se aa raha hai?
 * - vercel.json me "headers" entry dekho, ya
 * - next.config.js me headers() me, ya
 * - kisi API route me res.headers.set('access-control-allow-origin', '*')
 * Isko hata do (same-origin app hai, CORS ki zaroorat nahi) — warna koi bhi site
 * tumhare APIs ko cross-origin fetch kar sakti hai (cookies SameSite=Lax ki wajah se
 * bhej nahi paayegi, par public endpoints expose hote hain).
 * ------------------------------------------------------------------ */
