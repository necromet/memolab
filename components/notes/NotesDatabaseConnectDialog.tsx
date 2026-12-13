import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import DatabaseConnectForm from '../DatabaseConnectForm';
import { getDbConnections, saveDbConnection, testDbConnection } from '../../services/apiDatabaseAdapter';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Button } from '../ui/button';
import { TechnologyIcon } from '@memolab/ui/identity-icons';

export const NOTES_CONNECTIONS_CHANGED = 'memolab:notes_database_connections_changed';

interface NotesDatabaseConnectDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: (connection: { id: string; name: string }) => void;
}

export const NotesDatabaseConnectDialog: React.FC<NotesDatabaseConnectDialogProps> = ({
  isOpen,
  onClose,
  onConnected,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [saveStage, setSaveStage] = useState<'testing' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const clearSaveError = useCallback(() => setError(null), []);
  const pickerId = useId();
  const [connections, setConnections] = useState<{ id: string; name: string }[]>([]);
  const [selectedId, setSelectedId] = useState('new');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setSelectedId('new');
    setConnections([]);
    setLoading(true);
    setLoadError(null);
    getDbConnections().then(items => {
      if (active) setConnections(items.map(item => ({ id: String(item.id), name: item.name || `DB #${item.id}` })));
    }).catch(error => {
      if (active) setLoadError(error.message || 'Could not load saved connections');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [isOpen, reload]);

  const selectedConnection = connections.find(connection => connection.id === selectedId);

  const handleSave = async (connection: Parameters<typeof saveDbConnection>[0]) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setSaveStage('testing');
    setError(null);
    try {
      const result = await testDbConnection(connection);
      if (!result.success) throw new Error(result.error || 'Connection failed');
      setSaveStage('saving');
      const id = await saveDbConnection(connection);
      onConnected({ id, name: connection.name });
      window.dispatchEvent(new Event(NOTES_CONNECTIONS_CHANGED));
      toast.success(`Connected to ${connection.name}`, { description: 'Your SQL cell is ready to query this database.' });
      onClose();
    } catch (error: any) {
      setError(error.message || 'Could not connect to the database');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
      setSaveStage(null);
    }
  };

  return (
    <DatabaseConnectForm
      isOpen={isOpen}
      isSaving={isSaving}
      saveStage={saveStage}
      saveError={error}
      onClearSaveError={clearSaveError}
      useSavedConnection={!!selectedConnection}
      connectionPicker={
        <div className="space-y-3 min-w-0">
          <label htmlFor={pickerId} className="text-xs font-medium block text-base-content/65">Saved connections</label>
          <Select value={selectedId} onValueChange={setSelectedId} disabled={isSaving}>
            <SelectTrigger id={pickerId} aria-label="Saved connections"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="new">New connection…</SelectItem>
              {connections.map(connection => <SelectItem key={connection.id} value={connection.id}><span className="flex items-center gap-2"><TechnologyIcon name="postgresql" size={14} />{connection.name}</span></SelectItem>)}
            </SelectContent>
          </Select>
          {loading && <p role="status" className="text-xs text-base-content/70">Loading saved connections…</p>}
          {loadError && <div role="alert" className="text-xs text-error">{loadError} <Button variant="outline" size="xs" onClick={() => setReload(value => value + 1)}>Retry</Button></div>}
          {!loading && !loadError && <p className="text-xs text-base-content/70">Save a new connection once, then choose it here or from any SQL cell’s dropdown.</p>}
          {selectedConnection && <Button
            className="w-full"
            onClick={() => {
              onConnected(selectedConnection);
              onClose();
            }}
          >Use saved connection</Button>}
        </div>
      }
      onClose={() => {
        if (savingRef.current) return;
        setError(null);
        onClose();
      }}
      onSave={handleSave}
    />
  );
};
