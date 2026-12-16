import { useEffect, useState } from 'react';
import { getPdfThumbnail } from '../utils/pdf.js';
import { isPdfSample } from '../utils/samples.js';
import { useEditedImageSrc } from '../hooks/useEditedImageSrc.js';

function ImageThumbnail({ src, edit, className, alt }) {
  const displaySrc = useEditedImageSrc(src, edit);
  if (!displaySrc) {
    return <span className={`${className} thumb-loading`.trim()} aria-hidden="true" />;
  }
  return (
    <img
      src={displaySrc}
      alt={alt}
      className={className || undefined}
      loading="lazy"
      draggable={false}
    />
  );
}

function PdfThumbnail({ src, edit, className, alt }) {
  const [baseUrl, setBaseUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  const displayUrl = useEditedImageSrc(baseUrl, edit);

  useEffect(() => {
    let cancelled = false;
    setBaseUrl(null);
    setFailed(false);
    if (!src) return undefined;
    getPdfThumbnail(src)
      .then((dataUrl) => { if (!cancelled) setBaseUrl(dataUrl); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [src]);

  if (displayUrl) {
    return (
      <img
        src={displayUrl}
        alt={alt}
        className={className || undefined}
        draggable={false}
      />
    );
  }
  return (
    <span
      className={`${className ? `${className} ` : ''}thumb-pdf-fallback${failed ? ' is-failed' : ''}`}
      role="img"
      aria-label={alt || 'PDF'}
    >
      PDF
    </span>
  );
}

/** Превью образца: обычное изображение, изображение с правкой (кадр/масштаб) или первая страница PDF. */
export default function SampleThumbnail({ sample, className = '', alt = '' }) {
  const src = sample?.src || sample?.url;
  if (isPdfSample(sample)) {
    return <PdfThumbnail src={src} edit={sample.edit} className={className} alt={alt} />;
  }
  return <ImageThumbnail src={src} edit={sample.edit} className={className} alt={alt} />;
}
