import Head from 'next/head';
import { useEffect, useState } from 'react';
import recoveryCopy from '../public/recovery';

export default function NotFound() {
  const [copy, setCopy] = useState(() => recoveryCopy('en'));
  useEffect(() => setCopy(recoveryCopy()), []);
  return (
    <main className="recovery-page" lang={copy.lang}>
      <Head><title>{copy.missing}</title></Head>
      <h1>{copy.missing}</h1>
      <a className="btn-primary" href="/#dashboard">{copy.home}</a>
    </main>
  );
}
