import './globals.css';
import type { ReactNode } from 'react';
import Header from '@/components/Header';

export const metadata = { title: 'Scanner', description: 'Meme coin research scanner' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <Header />
        {children}
        <footer className="fixed bottom-0 inset-x-0 bg-neutral-900/90 text-[11px] text-neutral-500 text-center py-1 border-t border-neutral-800">
          Research signals, not financial advice. Not investment advice.
        </footer>
      </body>
    </html>
  );
}
