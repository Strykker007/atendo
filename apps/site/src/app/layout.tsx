import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { Tracking } from '@/components/Tracking';
import { SITE, TRACKING } from '@/lib/site';
import { themeScript } from '@/lib/theme';

// fontes no repositório (woff2, só latin): o build não baixa nada do Google — no docker build a
// rede falhava e derrubava a publicação (10/12/2026)
const display = localFont({ src: './fonts/sora.woff2', weight: '500 700', variable: '--font-display', display: 'swap' });
const body = localFont({ src: './fonts/source-sans-3.woff2', weight: '400 700', variable: '--font-body', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: SITE.title,
  description: SITE.description,
  alternates: { canonical: '/' },
  robots: { index: true, follow: true, 'max-image-preview': 'large' },
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    url: '/',
    siteName: SITE.name,
    title: SITE.title,
    description: SITE.description,
    images: [{ url: '/og.webp', width: 2560, height: 496 }],
  },
  twitter: { card: 'summary_large_image' },
  verification: { google: TRACKING.googleSiteVerification },
  icons: { icon: '/icon.png', apple: '/apple-icon.png' },
};

/** Dados estruturados (Google): a empresa e as redes sociais. */
const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE.name,
  url: SITE.url,
  logo: `${SITE.url}/icon.png`,
  sameAs: [SITE.social.instagram, SITE.social.facebook],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${display.variable} ${body.variable} scroll-smooth`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      </head>
      <body className="font-sans">
        {children}
        <Tracking />
      </body>
    </html>
  );
}
