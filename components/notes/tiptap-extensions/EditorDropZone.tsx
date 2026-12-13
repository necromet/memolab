import React from 'react';
import { Upload } from 'lucide-react';

interface EditorDropZoneProps {
  isDragOver: boolean;
}

export const EditorDropZone: React.FC<EditorDropZoneProps> = ({ isDragOver }) => {
  if (!isDragOver) return null;

  return (
    <div className="tiptap-drop-zone">
      <div className="flex flex-col items-center justify-center gap-3 p-8 text-primary">
        <div className="w-14 h-14 rounded-box flex items-center justify-center bg-primary/12 border border-primary/25 shadow-sm">
          <Upload size={24} className="text-primary" />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium text-base-content">
            Drop image or file here
          </p>
          <p className="text-xs mt-1 text-base-content/70">
            CSV, Parquet, JSON &amp; Excel load into local DuckDB. Images and Markdown import directly.
          </p>
        </div>
      </div>
    </div>
  );
};
