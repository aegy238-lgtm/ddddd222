export const WHATSAPP_DISPLAY_NUMBER = '01027633072';
export const WHATSAPP_E164 = '201027633072';

export function buildWhatsAppUrl(message?: string): string {
  const text = (message || 'مرحباً، أود الاستفسار عن عروض FAVO GIFTS STORE').trim();
  return `https://wa.me/${WHATSAPP_E164}?text=${encodeURIComponent(text)}`;
}

export function WhatsAppIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M16.004 2.667c-7.356 0-13.337 5.98-13.337 13.337 0 2.352.616 4.648 1.787 6.672L2.667 29.333l6.835-1.792a13.28 13.28 0 0 0 6.502 1.7c7.357 0 13.337-5.98 13.337-13.337S23.361 2.667 16.004 2.667zm0 24.337a10.97 10.97 0 0 1-5.598-1.531l-.401-.238-4.056 1.064 1.082-3.954-.261-.416a10.946 10.946 0 0 1-1.678-5.925c0-6.06 4.93-10.99 10.992-10.99 2.936 0 5.696 1.144 7.772 3.22a10.92 10.92 0 0 1 3.219 7.77c0 6.062-4.93 11.0-11.071 11.0zm6.029-8.234c-.33-.166-1.954-.964-2.257-1.074-.303-.11-.523-.165-.743.165-.22.331-.853 1.074-1.046 1.294-.193.22-.386.248-.716.083-.33-.166-1.395-.514-2.658-1.64-.982-.876-1.645-1.958-1.838-2.288-.193-.331-.021-.509.145-.674.149-.148.33-.386.496-.579.165-.193.22-.331.33-.551.11-.22.055-.413-.028-.579-.082-.165-.743-1.79-1.018-2.45-.268-.644-.541-.557-.743-.567-.193-.01-.413-.012-.633-.012-.22 0-.578.083-.881.413-.303.331-1.156 1.129-1.156 2.754s1.184 3.195 1.349 3.416c.165.22 2.33 3.558 5.644 4.988.788.34 1.404.544 1.884.696.791.251 1.512.216 2.081.131.635-.095 1.954-.799 2.23-1.57.275-.771.275-1.432.193-1.57-.083-.138-.303-.22-.633-.386z" />
    </svg>
  );
}

export function FloatingWhatsAppButton() {
  return (
    <a
      href={buildWhatsAppUrl()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`تواصل معنا عبر واتساب على الرقم ${WHATSAPP_DISPLAY_NUMBER}`}
      title={`تواصل واتساب: ${WHATSAPP_DISPLAY_NUMBER}`}
      className="fixed bottom-5 left-5 z-40 group inline-flex items-center gap-2.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-[#072612] shadow-[0_12px_32px_rgba(37,211,102,0.35)] border border-[#6ee79c]/40 px-3.5 py-3 transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f3d99a]"
    >
      <WhatsAppIcon className="w-6 h-6 shrink-0" />
      <span className="hidden sm:inline text-xs font-extrabold whitespace-nowrap pl-1">
        واتساب · <span dir="ltr">{WHATSAPP_DISPLAY_NUMBER}</span>
      </span>
    </a>
  );
}
