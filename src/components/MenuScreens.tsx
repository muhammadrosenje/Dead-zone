import React, { useState } from 'react';
import {
  Award,
  Copy,
  Crosshair,
  LogIn,
  LogOut,
  Play,
  RotateCcw,
  Settings as SettingsIcon,
  Shield,
  Trophy,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { MISSIONS } from '../game/missions';
import {
  CoopRoomState,
  GameOverStats,
  GameSettings,
  GraphicsQuality,
  LeaderboardEntry,
  PlayerProfile,
  ScreenView,
} from '../game/types';
import { WEAPON_ORDER, WEAPONS } from '../game/weapons';

interface MenuShellProps {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}

const ModalPanel: React.FC<MenuShellProps> = ({ title, onBack, children }) => (
  <div className="fixed inset-0 z-30 bg-[#0b0d10]/88 flex items-center justify-center p-4 overflow-y-auto">
    <div className="w-full max-w-3xl bg-[#12161e] border border-white/15 rounded-xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
      <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
        <h2 className="font-display text-2xl font-bold text-white">{title}</h2>
        <button
          onClick={onBack}
          className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-zinc-300 hover:text-white transition-colors cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

interface MainMenuProps {
  profile: PlayerProfile;
  firebaseUser: User | null;
  onNavigate: (view: ScreenView) => void;
  onPlaySolo: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  profile,
  firebaseUser,
  onNavigate,
  onPlaySolo,
}) => {
  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between p-6 sm:p-10 bg-gradient-to-r from-[#0b0d10]/92 via-[#0b0d10]/65 to-transparent">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-6">
        <div className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap">
          Dead Zone: Survival
        </div>
        <div className="flex items-center gap-4 text-xs sm:text-sm text-zinc-300">
          <span className="truncate max-w-[160px]">{profile.displayName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-amber-400 tabular-nums">{profile.coins} Coins</span>
          <button
            onClick={() => onNavigate('profile')}
            className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-medium text-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            {firebaseUser ? 'Account' : 'Sign In'}
          </button>
        </div>
      </header>

      {/* Main Focal Menu Stack */}
      <div className="max-w-xl space-y-6 my-auto">
        <div className="space-y-3">
          <div className="text-xs font-medium text-amber-400 tracking-wide">
            Quarantine Sector 04 · Wave Survival
          </div>
          <h1 className="font-display text-4xl sm:text-6xl font-bold text-white leading-[1.05] text-balance">
            Dead Zone: Survival
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 max-w-md leading-relaxed">
            Hold out against escalating waves of Walkers, Runners, and armored Tanks across an abandoned urban quarantine zone. Scavenge supplies, upgrade weapons, and deploy solo or in 4-player online co-op.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={onPlaySolo}
            className="px-6 py-3.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Play Solo</span>
          </button>
          <button
            onClick={() => onNavigate('lobby')}
            className="px-6 py-3.5 bg-[#161b24] hover:bg-[#1f2633] border border-white/15 text-white font-semibold text-sm rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Users className="w-4 h-4 text-amber-400" />
            <span>Multiplayer Co-op</span>
          </button>
        </div>

        <nav className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
          <button
            onClick={() => onNavigate('leaderboard')}
            className="px-3.5 py-2.5 bg-[#12161e]/90 hover:bg-[#1b212e] border border-white/10 rounded-lg text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Leaderboard</span>
          </button>
          <button
            onClick={() => onNavigate('missions')}
            className="px-3.5 py-2.5 bg-[#12161e]/90 hover:bg-[#1b212e] border border-white/10 rounded-lg text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Award className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Missions</span>
          </button>
          <button
            onClick={() => onNavigate('settings')}
            className="px-3.5 py-2.5 bg-[#12161e]/90 hover:bg-[#1b212e] border border-white/10 rounded-lg text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <SettingsIcon className="w-4 h-4 text-zinc-300 shrink-0" />
            <span>Settings</span>
          </button>
          <button
            onClick={() => onNavigate('profile')}
            className="px-3.5 py-2.5 bg-[#12161e]/90 hover:bg-[#1b212e] border border-white/10 rounded-lg text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <UserIcon className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Profile</span>
          </button>
        </nav>
      </div>

      {/* Controls & Career Summary Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-400">
        <div>
          Controls: WASD Move · Mouse Aim · Left-Click Fire · R Reload · F Flashlight · Shift Sprint · E Pick Up · 1-3 Weapons
        </div>
        <div className="tabular-nums">
          Best Wave: <strong className="text-zinc-200 font-mono">{profile.highestWave}</strong> · Total Kills:{' '}
          <strong className="text-zinc-200 font-mono">{profile.totalKills}</strong>
        </div>
      </footer>
    </div>
  );
};

interface MultiplayerLobbyProps {
  room: CoopRoomState | null;
  localPlayerId: string;
  error: string | null;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
  onBack: () => void;
}

export const MultiplayerLobby: React.FC<MultiplayerLobbyProps> = ({
  room,
  localPlayerId,
  error,
  onCreateRoom,
  onJoinRoom,
  onStartMatch,
  onLeaveRoom,
  onBack,
}) => {
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  const isHost = room ? room.hostId === localPlayerId : false;

  const copyCode = () => {
    if (!room) return;
    void navigator.clipboard?.writeText(room.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <ModalPanel
      title="Online Co-op Multiplayer"
      onBack={() => {
        if (room) onLeaveRoom();
        onBack();
      }}
    >
      {error && (
        <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-xs text-red-200">
          {error}
        </div>
      )}

      {!room ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-[#181d27] border border-white/10 rounded-lg p-5 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">Host a Squad Room</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Create a 2–4 player co-op session and share the generated 6-character room code with teammates.
            </p>
            <button
              onClick={onCreateRoom}
              className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm rounded-lg transition-colors cursor-pointer"
            >
              Create Room
            </button>
          </div>

          <div className="bg-[#181d27] border border-white/10 rounded-lg p-5 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">Join with Room Code</h3>
            <input
              type="text"
              maxLength={6}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="Enter 6-char code"
              className="w-full px-3.5 py-2.5 bg-[#0e1218] border border-white/15 rounded-lg font-mono text-sm text-white uppercase tracking-widest focus:outline-none focus:border-amber-400"
            />
            <button
              disabled={joinCode.trim().length < 4}
              onClick={() => onJoinRoom(joinCode.trim())}
              className={`w-full py-2.5 px-4 font-semibold text-sm rounded-lg transition-colors cursor-pointer ${
                joinCode.trim().length >= 4
                  ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                  : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
              }`}
            >
              Join Squad
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-[#181d27] border border-white/10 rounded-lg p-4">
            <div>
              <div className="text-xs text-zinc-400">
                Room Code · {room.transport === 'rtdb' ? 'Firebase Realtime Sync' : 'Live Co-op Server'}
              </div>
              <div className="font-mono text-3xl font-bold text-amber-400 tracking-widest">
                {room.code}
              </div>
            </div>
            <button
              onClick={copyCode}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copied ? 'Copied' : 'Copy Code'}</span>
            </button>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-400">
              Connected Survivors ({room.players.length}/4)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {room.players.map((p) => (
                <div
                  key={p.id}
                  className="bg-[#181d27] border border-white/10 rounded-lg px-4 py-3 flex items-center justify-between"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="text-sm font-medium text-white">{p.name}</span>
                  </div>
                  <span className="text-xs font-mono text-zinc-400">
                    {p.id === room.hostId ? 'HOST' : 'READY'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
            <button
              onClick={onLeaveRoom}
              className="px-4 py-2.5 rounded-lg bg-white/5 hover:bg-white/15 text-xs font-medium text-zinc-300 cursor-pointer"
            >
              Leave Room
            </button>
            {isHost ? (
              <button
                onClick={onStartMatch}
                className="px-6 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Start Co-op Match</span>
              </button>
            ) : (
              <div className="text-xs text-zinc-400">
                Waiting for host to start the match...
              </div>
            )}
          </div>
        </div>
      )}
    </ModalPanel>
  );
};

export const LeaderboardModal: React.FC<{
  entries: LeaderboardEntry[];
  currentUid: string;
  onBack: () => void;
}> = ({ entries, currentUid, onBack }) => (
  <ModalPanel title="Global Top 20 Survivors" onBack={onBack}>
    {entries.length === 0 ? (
      <div className="py-10 text-center text-sm text-zinc-400">
        No cloud runs recorded yet. Sign in with Google and survive waves to claim the #1 rank!
      </div>
    ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-white/10 text-xs text-zinc-400">
              <th className="py-2.5 pr-3">Rank</th>
              <th className="py-2.5 pr-3">Survivor</th>
              <th className="py-2.5 pr-3 text-right">Highest Wave</th>
              <th className="py-2.5 pr-3 text-right">Total Kills</th>
              <th className="py-2.5 text-right">Best Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 tabular-nums">
            {entries.map((entry, idx) => {
              const isSelf = entry.uid === currentUid;
              return (
                <tr key={entry.uid} className={isSelf ? 'bg-amber-500/10' : ''}>
                  <td className="py-2.5 pr-3 font-mono font-bold text-amber-400">#{idx + 1}</td>
                  <td className="py-2.5 pr-3 font-medium text-white">
                    {entry.displayName} {isSelf ? '(You)' : ''}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono text-zinc-200">
                    {entry.highestWave}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono text-zinc-200">
                    {entry.totalKills.toLocaleString()}
                  </td>
                  <td className="py-2.5 text-right font-mono text-zinc-300">
                    {entry.bestScore.toLocaleString()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
  </ModalPanel>
);

export const MissionsModal: React.FC<{
  profile: PlayerProfile;
  onBack: () => void;
}> = ({ profile, onBack }) => (
  <ModalPanel title="Survival Missions" onBack={onBack}>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
      {MISSIONS.map((m) => {
        const done = profile.completedMissions.includes(m.id);
        let prog = 0;
        if (done) prog = m.target;
        else if (m.type === 'waves') prog = Math.min(m.target, profile.highestWave);
        else if (m.type === 'kills') prog = Math.min(m.target, profile.totalKills);
        else if (m.type === 'supplies') prog = Math.min(m.target, profile.suppliesCollected);

        const pct = Math.round((prog / m.target) * 100);
        return (
          <div
            key={m.id}
            className="bg-[#181d27] border border-white/10 rounded-lg p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-white">{m.title}</h3>
                <p className="text-xs text-zinc-400 mt-0.5">{m.description}</p>
              </div>
              <span className="font-mono text-xs font-bold text-amber-400 whitespace-nowrap">
                +{m.rewardCoins} Coins
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs tabular-nums">
                <span className={done ? 'text-emerald-400 font-medium' : 'text-zinc-400'}>
                  {done ? 'Completed' : 'In Progress'}
                </span>
                <span className="font-mono text-zinc-300">
                  {prog} / {m.target}
                </span>
              </div>
              <div className="h-1.5 bg-zinc-800 rounded-sm overflow-hidden">
                <div
                  className={`h-full ${done ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  </ModalPanel>
);

export const SettingsModal: React.FC<{
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onBack: () => void;
}> = ({ settings, onChange, onBack }) => (
  <ModalPanel title="Settings" onBack={onBack}>
    <div className="space-y-5">
      <div className="space-y-2">
        <label className="text-sm font-medium text-zinc-200 block">Graphics Quality</label>
        <div className="grid grid-cols-3 gap-2">
          {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
            <button
              key={q}
              onClick={() => onChange({ ...settings, graphicsQuality: q })}
              className={`py-2 px-3 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                settings.graphicsQuality === q
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-[#181d27] hover:bg-[#1f2633] text-zinc-300 border border-white/10'
              }`}
            >
              {q === 'low' ? 'Low (Default)' : q}
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-400">
          {settings.graphicsQuality === 'low'
            ? 'Shadows & post-processing off, 1x pixel ratio cap, fast textures, and lighter zombie waves for smooth FPS.'
            : settings.graphicsQuality === 'medium'
              ? 'HDRI dusk sky, PBR normal/roughness maps, bloom & military color grading, 512px shadows, 1.5x pixel ratio.'
              : 'Full SSAO ambient occlusion, 1024px soft shadows, HDRI sky, bloom & color grading, and 2x pixel ratio.'}
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <span className="font-medium text-zinc-200">Mouse Sensitivity</span>
          <span className="font-mono text-amber-400 tabular-nums">
            {settings.mouseSensitivity.toFixed(2)}x
          </span>
        </div>
        <input
          type="range"
          min={0.3}
          max={2.5}
          step={0.05}
          value={settings.mouseSensitivity}
          onChange={(e) => onChange({ ...settings, mouseSensitivity: parseFloat(e.target.value) })}
          className="w-full accent-amber-500 cursor-pointer"
        />
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <span className="font-medium text-zinc-200">Sound Effects Volume</span>
          <span className="font-mono text-amber-400 tabular-nums">
            {Math.round(settings.soundVolume * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.soundVolume}
          onChange={(e) => onChange({ ...settings, soundVolume: parseFloat(e.target.value) })}
          className="w-full accent-amber-500 cursor-pointer"
        />
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <span className="font-medium text-zinc-200">Background Music Volume</span>
          <span className="font-mono text-amber-400 tabular-nums">
            {Math.round(settings.musicVolume * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.musicVolume}
          onChange={(e) => onChange({ ...settings, musicVolume: parseFloat(e.target.value) })}
          className="w-full accent-amber-500 cursor-pointer"
        />
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-zinc-200 block">On-Screen Touch Controls</label>
        <div className="grid grid-cols-3 gap-2">
          {(['auto', 'on', 'off'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => onChange({ ...settings, touchControls: mode })}
              className={`py-2 px-3 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                settings.touchControls === mode
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-[#181d27] hover:bg-[#1f2633] text-zinc-300 border border-white/10'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>
    </div>
  </ModalPanel>
);

export const ProfileModal: React.FC<{
  profile: PlayerProfile;
  firebaseUser: User | null;
  authNotice: string | null;
  onGoogleLogin: () => void;
  onGuestLogin: () => void;
  onSignOut: () => void;
  onUpdateDisplayName: (name: string) => void;
  onBack: () => void;
}> = ({
  profile,
  firebaseUser,
  authNotice,
  onGoogleLogin,
  onGuestLogin,
  onSignOut,
  onUpdateDisplayName,
  onBack,
}) => {
  const [nameInput, setNameInput] = useState(profile.displayName);

  return (
    <ModalPanel title="Survivor Profile" onBack={onBack}>
      <div className="space-y-5">
        {authNotice && (
          <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/35 text-xs text-amber-200">
            {authNotice}
          </div>
        )}

        <div className="bg-[#181d27] border border-white/10 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-zinc-400">
              {firebaseUser
                ? firebaseUser.isAnonymous
                  ? 'Signed in as Cloud Guest'
                  : `Signed in via Google (${firebaseUser.email || 'Verified'})`
                : 'Local Guest Session'}
            </div>
            <div className="font-display text-xl font-bold text-white">{profile.displayName}</div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!firebaseUser || firebaseUser.isAnonymous ? (
              <>
                <button
                  onClick={onGoogleLogin}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Google Sign-In</span>
                </button>
                {!firebaseUser && (
                  <button
                    onClick={onGuestLogin}
                    className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-medium text-xs cursor-pointer"
                  >
                    Guest Login
                  </button>
                )}
              </>
            ) : (
              <button
                onClick={onSignOut}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 font-medium text-xs flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>

        {/* Callsign Editor */}
        <div className="flex gap-2">
          <input
            type="text"
            maxLength={32}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Survivor Callsign"
            className="flex-1 px-3.5 py-2 bg-[#0e1218] border border-white/15 rounded-lg text-sm text-white focus:outline-none focus:border-amber-400"
          />
          <button
            onClick={() => onUpdateDisplayName(nameInput.trim() || 'Survivor')}
            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
          >
            Save Name
          </button>
        </div>

        {/* Career Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
          <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
            <div className="text-xs text-zinc-400">Highest Wave</div>
            <div className="font-mono text-2xl font-bold text-amber-400">{profile.highestWave}</div>
          </div>
          <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
            <div className="text-xs text-zinc-400">Total Kills</div>
            <div className="font-mono text-2xl font-bold text-white">
              {profile.totalKills.toLocaleString()}
            </div>
          </div>
          <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
            <div className="text-xs text-zinc-400">Best Score</div>
            <div className="font-mono text-2xl font-bold text-white">
              {profile.bestScore.toLocaleString()}
            </div>
          </div>
          <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
            <div className="text-xs text-zinc-400">Coins</div>
            <div className="font-mono text-2xl font-bold text-emerald-400">{profile.coins}</div>
          </div>
        </div>

        {/* Armory Unlocks Summary */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-zinc-400">Armory Progression</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {WEAPON_ORDER.map((id) => {
              const unlocked = id === 'pistol' || profile.unlockedWeapons.includes(id);
              const lvl = profile.weaponUpgrades[id] ?? 0;
              return (
                <div
                  key={id}
                  className="bg-[#181d27] border border-white/10 rounded-lg px-3.5 py-2.5 flex items-center justify-between text-xs"
                >
                  <span className="font-medium text-white">{WEAPONS[id].shortName}</span>
                  <span className={unlocked ? 'font-mono text-emerald-400' : 'text-zinc-500'}>
                    {unlocked ? `Tier ${lvl + 1}` : 'Locked'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </ModalPanel>
  );
};

export const PauseModal: React.FC<{
  onResume: () => void;
  onSettings: () => void;
  onQuit: () => void;
}> = ({ onResume, onSettings, onQuit }) => (
  <div className="fixed inset-0 z-30 bg-[#0b0d10]/82 flex items-center justify-center p-4">
    <div className="w-full max-w-sm bg-[#12161e] border border-white/15 rounded-xl p-6 space-y-4">
      <div className="flex items-center gap-2.5">
        <Shield className="w-5 h-5 text-amber-400" />
        <h2 className="font-display text-2xl font-bold text-white">Deployment Paused</h2>
      </div>
      <div className="space-y-2.5 pt-2">
        <button
          onClick={onResume}
          className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm rounded-lg transition-colors cursor-pointer"
        >
          Resume Game
        </button>
        <button
          onClick={onSettings}
          className="w-full py-3 bg-white/10 hover:bg-white/20 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
        >
          Settings
        </button>
        <button
          onClick={onQuit}
          className="w-full py-3 bg-red-950/60 hover:bg-red-900/70 border border-red-500/30 text-red-200 font-medium text-sm rounded-lg transition-colors cursor-pointer"
        >
          Abort to Main Menu
        </button>
      </div>
    </div>
  </div>
);

export const GameOverModal: React.FC<{
  stats: GameOverStats;
  onPlayAgain: () => void;
  onMainMenu: () => void;
}> = ({ stats, onPlayAgain, onMainMenu }) => (
  <div className="fixed inset-0 z-30 bg-[#0b0d10]/88 flex items-center justify-center p-4">
    <div className="w-full max-w-lg bg-[#12161e] border border-red-500/30 rounded-xl p-6 space-y-5">
      <div className="space-y-1 border-b border-white/10 pb-4">
        <div className="text-xs font-medium text-red-400">Survivor Overrun</div>
        <h2 className="font-display text-3xl font-bold text-white">Game Over</h2>
      </div>

      <div className="grid grid-cols-2 gap-3 tabular-nums">
        <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
          <div className="text-xs text-zinc-400">Wave Reached</div>
          <div className="font-mono text-2xl font-bold text-amber-400">{stats.wave}</div>
        </div>
        <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
          <div className="text-xs text-zinc-400">Zombies Eliminated</div>
          <div className="font-mono text-2xl font-bold text-white">{stats.kills}</div>
        </div>
        <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
          <div className="text-xs text-zinc-400">Final Score</div>
          <div className="font-mono text-2xl font-bold text-white">
            {stats.score.toLocaleString()}
          </div>
        </div>
        <div className="bg-[#181d27] border border-white/10 rounded-lg p-3.5">
          <div className="text-xs text-zinc-400">Coins Earned</div>
          <div className="font-mono text-2xl font-bold text-emerald-400">+{stats.coinsEarned}</div>
        </div>
      </div>

      {stats.missionsCompleted.length > 0 && (
        <div className="bg-emerald-950/35 border border-emerald-500/30 rounded-lg p-3.5 text-xs text-emerald-200">
          Completed {stats.missionsCompleted.length} mission(s) this run!
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <button
          onClick={onPlayAgain}
          className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Deploy Again</span>
        </button>
        <button
          onClick={onMainMenu}
          className="flex-1 py-3 bg-white/10 hover:bg-white/20 text-white font-medium text-sm rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Crosshair className="w-4 h-4" />
          <span>Main Menu</span>
        </button>
      </div>
    </div>
  </div>
);
