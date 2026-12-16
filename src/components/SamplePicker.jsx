import { useState } from 'react';
import { IconUpload, IconImage } from './Icons.jsx';
import SampleThumbnail from './SampleThumbnail.jsx';
import { LABELS } from '../config.js';

function SampleCard({ sample, onSelect }) {
  return (
    <button
      type="button"
      className="sample-card"
      onClick={() => onSelect(sample.key)}
      aria-label={`Открыть образец: ${sample.label}`}
    >
      <span className="sample-thumb">
        <SampleThumbnail sample={sample} />
      </span>
      <span className="sample-label">{sample.label}</span>
    </button>
  );
}

function groupBuiltins(samples) {
  const groups = [];
  const map = new Map();
  for (const sample of samples) {
    const name = sample.group || 'Образцы';
    if (!map.has(name)) {
      const group = { name, items: [] };
      map.set(name, group);
      groups.push(group);
    }
    map.get(name).items.push(sample);
  }
  return groups;
}

export default function SamplePicker({ builtinSamples, customSamples, onSelect, onUploadClick, onDropFiles }) {
  const [dragOver, setDragOver] = useState(false);
  const groups = groupBuiltins(builtinSamples);
  const hasCustom = customSamples.length > 0;
  const isEmpty = builtinSamples.length === 0 && !hasCustom;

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

        {groups.map((group) => (
          <section className="picker-section" key={group.name} aria-label={group.name}>
            <h2 className="picker-section-title">{group.name}</h2>
            <div className="sample-grid">
              {group.items.map((sample) => (
                <SampleCard key={sample.key} sample={sample} onSelect={onSelect} />
              ))}
            </div>
          </section>
        ))}

        {hasCustom && (
          <section className="picker-section" aria-label="Мои файлы">
            <h2 className="picker-section-title">
              <IconImage size={16} /> Мои файлы
            </h2>
            <div className="sample-grid">
              {customSamples.map((sample) => (
                <SampleCard key={sample.key} sample={sample} onSelect={onSelect} />
              ))}
            </div>
          </section>
        )}

        <div className="picker-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={onUploadClick}>
            <IconUpload size={20} />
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
