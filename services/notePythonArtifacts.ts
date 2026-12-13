export interface PythonArtifacts {
  artifacts?: unknown[];
  artifactManifest?: unknown;
}

export interface SavedPythonArtifact {
  artifactId: string;
  versionId: string;
  presentationId: string;
}

export function pythonArtifactPreview(_output: PythonArtifacts) {
  return [];
}

export async function persistPythonArtifacts(_noteId: string, _output: PythonArtifacts): Promise<{ refs: SavedPythonArtifact[]; omitted: number }> {
  return { refs: [], omitted: 0 };
}
