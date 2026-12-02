import type { Metadata, Viewport } from 'next';
import { Heebo } from 'next/font/google';
import type { ReactNode } from 'react';
import { productName, productTagline } from '../../shared/labels';
import { QueryProvider } from '../components/QueryProvider';
import { serverApi } from '../lib/serverApi';
import type { SessionUser } from '../lib/types';
import './globals.css';

const heebo = Heebo({
  subsets: ['hebrew', 'latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  preload: true,
  adjustFontFallback: false,
  variable: '--font-heebo',
});

export const metadata: Metadata = {
  title: productName,
  description: productTagline,
  applicationName: productName,
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: productName,
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#F7F7F5',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const initialSession = await serverApi<SessionUser>('/api/auth/me');
  return (
    <html lang="he" dir="rtl">
      <body className={`${heebo.variable} ${heebo.className}`}>
        <QueryProvider initialSession={initialSession}>{children}</QueryProvider>
      </body>
    </html>
  );
}
