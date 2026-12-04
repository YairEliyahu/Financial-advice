import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { productName, productTagline } from '../../shared/labels';
import { QueryProvider } from '../components/QueryProvider';
import { serverApi } from '../lib/serverApi';
import type { SessionUser } from '../lib/types';
import './globals.css';

const heebo = localFont({
  src: [
    { path: '../fonts/heebo-hebrew-400.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/heebo-latin-400.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/heebo-hebrew-500.woff2', weight: '500', style: 'normal' },
    { path: '../fonts/heebo-latin-500.woff2', weight: '500', style: 'normal' },
    { path: '../fonts/heebo-hebrew-600.woff2', weight: '600', style: 'normal' },
    { path: '../fonts/heebo-latin-600.woff2', weight: '600', style: 'normal' },
    { path: '../fonts/heebo-hebrew-700.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/heebo-latin-700.woff2', weight: '700', style: 'normal' },
  ],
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
