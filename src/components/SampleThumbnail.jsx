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

function PdfThumbnail({ src, className, alt }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    getPdfThumbnail(src)
      .then((dataUrl) => { if (!cancelled) setUrl(dataUrl); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [src]);

  if (url) {
    return (
      <img
        src={url}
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
    return <PdfThumbnail src={src} className={className} alt={alt} />;
  }
  return <ImageThumbnail src={src} edit={sample.edit} className={className} alt={alt} />;
}
