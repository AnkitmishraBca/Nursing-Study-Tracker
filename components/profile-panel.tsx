'use client';

/**
 * Settings me lagane wala "Profiles" panel — bina login, bina server.
 *
 *   import ProfilePanel from '@/components/profile-panel';
 *   <ProfilePanel />
 *
 * Kaam: profile switch / naya profile / rename / delete / export-import code.
 * Har profile ka data alag localStorage key me hota hai (lib/device-profile.ts).
 * Login ki zaroorat nahi.
 */
import { useEffect, useState } from 'react';
import {
  createProfile,
  deleteProfile,
  exportProfileCode,
  getActiveProfileId,
  importProfileCode,
  listProfiles,
  renameProfile,
  switchProfile,
  type Profile,
} from '@/lib/device-profile';

export default function ProfilePanel() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [active, setActive] = useState<string>('default');
  const [newName, setNewName] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  function refresh() {
    setProfiles(listProfiles());
    setActive(getActiveProfileId());
  }

  useEffect(refresh, []);

  function add() {
    if (!newName.trim()) return;
    const p = createProfile(newName);
    setNewName('');
    setMsg({ kind: 'ok', text: `Profile "${p.name}" ban gaya — usko select karke fresh shuru karo.` });
    refresh();
  }

  function copyCode() {
    try {
      const c = exportProfileCode();
      setCode(c);
      navigator.clipboard?.writeText(c).catch(() => {});
      setMsg({ kind: 'ok', text: 'Export code ban gaya (copy ho gaya). Dusre phone me paste karke import karo.' });
    } catch {
      setMsg({ kind: 'err', text: 'Export fail.' });
    }
  }

  function importCode() {
    try {
      const p = importProfileCode(code);
      setMsg({ kind: 'ok', text: `"${p.name}" profile import ho gaya — select karke dekh lo.` });
      setCode('');
      refresh();
    } catch {
      setMsg({ kind: 'err', text: 'Code galat hai (adhura paste hua?).' });
    }
  }

  return (
    <section style={s.card}>
      <header style={s.head}>
        <div>
          <h2 style={s.h2}>👤 Profiles</h2>
          <p style={s.sub}>
            Har profile ka data alag. Tumhara phone kisi ko de to naya profile bana do — tumhara plan safe rahega.
          </p>
        </div>
      </header>

      {msg && <div style={msg.kind === 'ok' ? s.ok : s.err}>{msg.text}</div>}

      <div style={s.list}>
        {profiles.map((p) => {
          const isActive = p.id === active;
          return (
            <div key={p.id} style={{ ...s.row, borderColor: isActive ? 'rgba(34,211,238,0.45)' : 'rgba(120,140,180,0.16)' }}>
              <button
                type="button"
                style={s.nameBtn}
                onClick={() => (isActive ? undefined : switchProfile(p.id))}
                title={isActive ? 'Active profile' : 'Is profile par switch karo'}
              >
                <span style={{ ...s.dot, background: isActive ? '#22d3ee' : '#475569' }} />
                <span style={{ fontWeight: isActive ? 700 : 500 }}>{p.name}</span>
                {isActive && <span style={s.tag}>active</span>}
              </button>
              <div style={s.actions}>
                <button
                  type="button"
                  style={s.mini}
                  onClick={() => {
                    const n = prompt('Naya naam:', p.name);
                    if (n) {
                      renameProfile(p.id, n);
                      refresh();
                    }
                  }}
                >
                  ✏️
                </button>
                <button
                  type="button"
                  style={s.miniDanger}
                  onClick={() => {
                    if (!confirm(`"${p.name}" ka poora data delete ho jaayega. Pakka?`)) return;
                    const ok = deleteProfile(p.id);
                    if (!ok) setMsg({ kind: 'err', text: 'Last profile delete nahi ho sakta.' });
                    refresh();
                  }}
                >
                  🗑️
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div style={s.addRow}>
        <input
          style={s.input}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Naya profile (jaise: Guest / Didi / Test)"
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" style={s.primary} onClick={add} disabled={!newName.trim()}>
          + Add
        </button>
      </div>

      {newName.trim() && (
        <p style={s.note}>
          Note: naya profile <b>khali</b> shuru hota hai. Us par switch karne ke baad page reload hoga.
        </p>
      )}

      <details style={s.details}>
        <summary style={s.summary}>📦 Data ko dusre phone me le jao (export / import)</summary>
        <p style={s.note}>
          Login nahi hai, isliye sync ka sabse simple tarika: active profile ka code banao, dusre phone me paste
          karo. Purana data safe rehta hai (naya profile banta hai).
        </p>
        <div style={s.addRow}>
          <button type="button" style={s.ghost} onClick={copyCode}>Export code banao / copy</button>
          <button
            type="button"
            style={s.ghost}
            onClick={() => {
              const c = exportProfileCode();
              const blob = new Blob([c], { type: 'text/plain' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `nursing-tracker-backup-${new Date().toISOString().slice(0, 10)}.txt`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            Backup file download
          </button>
        </div>
        <textarea
          style={s.textarea}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Yahan export code paste karo (ya backup file ka content)…"
          rows={3}
        />
        <button type="button" style={s.primary} onClick={importCode} disabled={!code.trim()}>
          Import karo (naya profile banega)
        </button>
      </details>
    </section>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: {
    border: '1px solid rgba(120,140,180,0.20)',
    borderRadius: 18,
    padding: '18px 16px',
    background: 'linear-gradient(180deg, rgba(20,24,38,0.72), rgba(11,13,22,0.82))',
    color: '#e8ecf6',
    display: 'grid',
    gap: 12,
  },
  head: { display: 'flex', justifyContent: 'space-between', gap: 10 },
  h2: { margin: 0, fontSize: 17, fontWeight: 800 },
  sub: { margin: '4px 0 0', fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5 },
  list: { display: 'grid', gap: 8 },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '10px 12px',
    borderRadius: 12,
    background: 'rgba(255,255,255,0.03)',
    border: '1px solid rgba(120,140,180,0.16)',
  },
  nameBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    background: 'transparent',
    border: 'none',
    color: '#e8ecf6',
    fontSize: 13,
    cursor: 'pointer',
    textAlign: 'left',
    padding: 0,
  },
  dot: { width: 8, height: 8, borderRadius: 999, display: 'inline-block' },
  tag: {
    fontSize: 9.5,
    padding: '2px 7px',
    borderRadius: 999,
    color: '#7dd3fc',
    background: 'rgba(56,189,248,0.10)',
    border: '1px solid rgba(56,189,248,0.28)',
  },
  actions: { display: 'flex', gap: 6 },
  mini: {
    padding: '5px 8px',
    fontSize: 11,
    background: 'transparent',
    border: '1px solid rgba(120,140,180,0.28)',
    borderRadius: 8,
    color: '#cbd5e1',
    cursor: 'pointer',
  },
  miniDanger: {
    padding: '5px 8px',
    fontSize: 11,
    background: 'rgba(244,63,94,0.08)',
    border: '1px solid rgba(244,63,94,0.28)',
    borderRadius: 8,
    color: '#fecdd3',
    cursor: 'pointer',
  },
  addRow: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  input: {
    flex: 1,
    minWidth: 160,
    padding: '10px 12px',
    fontSize: 13,
    color: '#eef4ff',
    background: 'rgba(8,10,18,0.85)',
    border: '1px solid rgba(120,140,180,0.26)',
    borderRadius: 10,
    outline: 'none',
  },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    fontSize: 11,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    color: '#a5f3fc',
    background: 'rgba(8,10,18,0.9)',
    border: '1px solid rgba(120,140,180,0.26)',
    borderRadius: 10,
    outline: 'none',
    resize: 'vertical',
  },
  primary: {
    padding: '10px 14px',
    fontSize: 12.5,
    fontWeight: 700,
    color: '#04121a',
    background: 'linear-gradient(135deg, #22d3ee, #a855f7)',
    border: 'none',
    borderRadius: 10,
    cursor: 'pointer',
  },
  ghost: {
    padding: '8px 12px',
    fontSize: 11.5,
    fontWeight: 600,
    color: '#cbd5e1',
    background: 'transparent',
    border: '1px solid rgba(120,140,180,0.30)',
    borderRadius: 10,
    cursor: 'pointer',
  },
  details: { display: 'grid', gap: 8, paddingTop: 4, borderTop: '1px dashed rgba(120,140,180,0.18)' },
  summary: { cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#cbd5e1' },
  note: { margin: 0, fontSize: 11, lineHeight: 1.55, color: '#8b97ab' },
  ok: {
    padding: '9px 11px',
    fontSize: 12,
    color: '#bbf7d0',
    background: 'rgba(34,197,94,0.10)',
    border: '1px solid rgba(34,197,94,0.30)',
    borderRadius: 10,
  },
  err: {
    padding: '9px 11px',
    fontSize: 12,
    color: '#fecdd3',
    background: 'rgba(244,63,94,0.10)',
    border: '1px solid rgba(244,63,94,0.30)',
    borderRadius: 10,
  },
};
