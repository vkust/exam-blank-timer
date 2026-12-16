import { useState } from 'react';
import { IconUpload } from './Icons.jsx';
import SampleThumbnail from './SampleThumbnail.jsx';
import { LABELS } from '../config.js';

function SampleCard({ sample, onSelect }) {
  const isLocal = sample.type === 'local';
  return (
    <button
      type="button"
      className="sample-card"
      onClick={() => onSelect(sample.key)}
      aria-label={`Открыть образец: ${sample.label}${isLocal ? ' (локальный файл, только в этом браузере)' : ''}`}
    >
      <span className="sample-thumb">
        <SampleThumbnail sample={sample} />
        {isLocal && (
          <span
            className="sample-local-badge"
            title="Файл загружен локально и виден только в этом браузере"
          >
            локально
          </span>
        )}
      </span>
      <span className="sample-label">{sample.label}</span>
    </button>
  );
}

export default function SamplePicker({ samples, onSelect, onUploadClick, onDropFiles }) {
  const [dragOver, setDragOver] = useState(false);
  const isEmpty = samples.length === 0;

  return (
    <div
      className={`picker${dragOver ? ' is-dragover' : ''}`}
      onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        const files = Array.from(event.dataTransfer?.files || []);
        if (files.length) onDropFiles(files);
      }}
    >
      <div className="picker-inner">
        <header className="picker-header">
          <h1>{isEmpty ? 'Добавьте первый бланк' : LABELS.ADD_SAMPLE}</h1>
          <p className="picker-subtitle">
            Выберите готовый бланк, загрузите свой файл (изображение или PDF) или перетащите файлы в окно.
          </p>
        </header>

        <section className="picker-section" aria-label="Бланк">
          <h2 className="picker-section-title">Бланк</h2>
          {isEmpty ? (
            <p className="picker-empty">Бланков пока нет. Загрузите файл с устройства.</p>
          ) : (
            <div className="sample-grid">
              {samples.map((sample) => (
                <SampleCard key={sample.key} sample={sample} onSelect={onSelect} />
              ))}
            </div>
          )}
        </section>

        <div className="picker-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={onUploadClick}>
            <IconUpload size={18} />
            {LABELS.UPLOAD_BTN}
          </button>
        </div>
      </div>

      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <IconUpload size={36} />
          <span>Отпустите файлы, чтобы загрузить</span>
        </div>
      )}
    </div>
  );
}
