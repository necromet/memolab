import React, { useState, useEffect, useRef, useId } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CheckCircle2, XCircle, Eye, EyeOff } from 'lucide-react';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { testDbConnection } from '../services/apiDatabaseAdapter';
import type { DatabaseConnectionInput } from '../types';
import './database/DatabaseConnection.css';
import { TechnologyIcon } from '@memolab/ui/identity-icons';

interface DatabaseConnectFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (conn: DatabaseConnectionInput) => void;
  initialData?: Omit<DatabaseConnectionInput, 'password'> | null;
  isSaving?: boolean;
  saveError?: string | null;
  saveStage?: 'testing' | 'saving' | null;
  onClearSaveError?: () => void;
  connectionPicker?: React.ReactNode;
  useSavedConnection?: boolean;
}

const DatabaseConnectForm: React.FC<DatabaseConnectFormProps> = ({ isOpen, onClose, onSave, initialData, isSaving = false, saveError, saveStage, onClearSaveError, connectionPicker, useSavedConnection = false }) => {
  const formId = useId();
  const reducedMotion = useReducedMotion();
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [ssl, setSsl] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        setName(initialData.name);
        setHost(initialData.host);
        setPort(initialData.port.toString());
        setDatabase(initialData.database);
        setUser(initialData.user);
        setSsl(initialData.ssl || false);
        setPassword('');
      } else {
        setName('');
        setHost('');
        setPort('5432');
        setDatabase('');
        setUser('');
        setPassword('');
        setSsl(false);
      }
      setTestState('idle');
      setTestMessage('');
      setShowPassword(false);
    } else {
      setPassword('');
    }
  }, [isOpen, initialData]);

  useEffect(() => {
    setTestState('idle');
    setTestMessage('');
    onClearSaveError?.();
  }, [host, port, database, user, password, ssl, onClearSaveError]);

  const portNumber = port.trim() ? Number(port) : 5432;
  const validPort = (!port.trim() || /^\d+$/.test(port.trim())) && portNumber >= 1 && portNumber <= 65_535;

  const handleTest = async () => {
    onClearSaveError?.();
    setTestState('testing');
    setTestMessage('');
    try {
      const result = await testDbConnection({
        host: host.trim(), port: portNumber, database: database.trim(), user: user.trim(), password, ssl,
      });
      if (result.success) {
        setTestState('success');
        setTestMessage(`Connected — ${result.version?.substring(0, 60) || 'OK'}`);
      } else {
        setTestState('error');
        setTestMessage(result.error || 'Connection failed');
      }
    } catch (err: any) {
      setTestState('error');
      setTestMessage(err.message || 'Connection failed');
    }
  };

  const handleSave = () => {
    if (!canSave || busy) return;
    onSave({ name: name.trim(), host: host.trim(), port: portNumber, database: database.trim(), user: user.trim(), password, ssl });
  };

  const canTest = validPort && host.trim() && database.trim() && user.trim() && password;
  const canSave = validPort && name.trim() && host.trim() && database.trim() && user.trim() && (initialData || password);
  const busy = isSaving || testState === 'testing';
  const feedbackState = isSaving ? saveStage || 'saving' : saveError ? 'error' : testState;
  const feedbackMessage = isSaving
    ? saveStage === 'testing' ? 'Checking your database connection…' : 'Saving your connection…'
    : saveError || (testState === 'testing' ? 'Checking your database connection…' : testMessage);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="database-connect-dialog max-w-md max-h-[90dvh] overflow-y-auto rounded-xl"
        onOpenAutoFocus={(event) => { event.preventDefault(); nameRef.current?.focus(); }}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={(event) => { if (busy) event.preventDefault(); }}
        aria-busy={busy}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <span className="database-connect-icon"><TechnologyIcon name="postgresql" size={20} /></span>
            {connectionPicker ? 'Database Connection' : initialData ? 'Edit Connection' : 'New Connection'}
          </DialogTitle>
          <DialogDescription className="text-base-content/70 text-left">Connect to a PostgreSQL database</DialogDescription>
        </DialogHeader>

        {connectionPicker}
        {!useSavedConnection && <fieldset disabled={busy} className="space-y-3 min-w-0">
          <div>
            <label htmlFor={`${formId}-name`} className="text-xs font-medium mb-1 block text-base-content/70">Connection Name</label>
            <Input id={`${formId}-name`} ref={nameRef} value={name} onChange={(e) => { setName(e.target.value); onClearSaveError?.(); }} placeholder="My Database" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label htmlFor={`${formId}-host`} className="text-xs font-medium mb-1 block text-base-content/70">Host</label>
              <Input id={`${formId}-host`} value={host} onChange={(e) => setHost(e.target.value)} placeholder="localhost" />
            </div>
            <div>
              <label htmlFor={`${formId}-port`} className="text-xs font-medium mb-1 block text-base-content/70">Port</label>
              <Input
                id={`${formId}-port`}
                inputMode="numeric"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="5432"
                aria-invalid={!validPort}
                aria-describedby={!validPort ? `${formId}-port-error` : undefined}
              />
            </div>
            {!validPort && <p id={`${formId}-port-error`} className="col-span-3 text-xs text-error">Enter a port from 1 to 65535.</p>}
          </div>
          <div>
            <label htmlFor={`${formId}-database`} className="text-xs font-medium mb-1 block text-base-content/70">Database</label>
            <Input id={`${formId}-database`} value={database} onChange={(e) => setDatabase(e.target.value)} placeholder="postgres" />
          </div>
          <div>
            <label htmlFor={`${formId}-user`} className="text-xs font-medium mb-1 block text-base-content/70">Username</label>
            <Input id={`${formId}-user`} value={user} onChange={(e) => setUser(e.target.value)} placeholder="postgres" />
          </div>
          <div>
            <label htmlFor={`${formId}-password`} className="text-xs font-medium mb-1 block text-base-content/70">
              Password {initialData && <span className="font-normal opacity-60">(leave blank to keep existing)</span>}
            </label>
            <div className="relative">
              <Input
                id={`${formId}-password`}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
                className="btn btn-ghost btn-square btn-xs absolute right-1.5 top-1/2 -translate-y-1/2 text-base-content/70"
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <label htmlFor={`${formId}-ssl`} className="text-xs font-medium block text-base-content">SSL</label>
              <p className="text-ui-meta mt-0.5 text-base-content/65">Use an encrypted connection</p>
            </div>
            <Switch id={`${formId}-ssl`} checked={ssl} onCheckedChange={setSsl} />
          </div>

          <AnimatePresence initial={false} mode="wait">
            {feedbackState !== 'idle' && (
              <motion.div
                key={feedbackState}
                initial={{ opacity: 0, height: reducedMotion ? 'auto' : 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: reducedMotion ? 'auto' : 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.18 }}
                className="overflow-hidden"
              >
                <div
                  role={feedbackState === 'error' ? 'alert' : 'status'}
                  className="database-connect-feedback flex items-start gap-2 rounded-box p-3 text-xs"
                  data-status={feedbackState}
                >
                  {(feedbackState === 'testing' || feedbackState === 'saving') && <MathCurveLoader size={15} color="currentColor" className="shrink-0" />}
                  {feedbackState === 'success' && <CheckCircle2 size={15} className="shrink-0" />}
                  {feedbackState === 'error' && <XCircle size={15} className="shrink-0" />}
                  <span className="min-w-0 break-words leading-relaxed">{feedbackMessage}</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex gap-2 pt-2 border-t border-base-300">
            <Button
              variant="outline"
              onClick={handleTest}
              disabled={!canTest || testState === 'testing'}
              className="database-connect-button flex-1"
            >
              {testState === 'testing' ? <MathCurveLoader size={14} color="currentColor" className="mr-1.5" /> : null}
              Test
            </Button>
            <Button
              onClick={handleSave}
              disabled={!canSave || busy}
              className="database-connect-button flex-1"
            >
              {isSaving && <MathCurveLoader size={14} color="currentColor" className="mr-1.5" />}
              {isSaving ? 'Connecting...' : initialData ? 'Update & Connect' : 'Save & Connect'}
            </Button>
          </div>
        </fieldset>}
      </DialogContent>
    </Dialog>
  );
};

export default DatabaseConnectForm;
