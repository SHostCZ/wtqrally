import { formatSpokenNote } from './pacenotes.js';

/**
 * WTQ Rally — Voice Co-Driver (Web Speech API)
 * Speaks upcoming pacenotes ahead of each corner in Czech or English.
 */
export class CoDriver {
  constructor() {
    this.enabled = true;
    this.lang = 'cs'; // 'cs' | 'en'
    this.spokenIds = new Set();
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  reset() {
    this.spokenIds.clear();
    if (this.supported) {
      window.speechSynthesis.cancel();
    }
  }

  setEnabled(val) {
    this.enabled = val;
    if (!val && this.supported) {
      window.speechSynthesis.cancel();
    }
  }

  setLang(lang) {
    this.lang = lang;
  }

  /**
   * Must be called inside a user tap handler on iPhone Safari to unlock Web Speech API.
   */
  unlock() {
    if (!this.supported) return;
    try {
      const silent = new SpeechSynthesisUtterance('');
      silent.volume = 0;
      window.speechSynthesis.speak(silent);
    } catch {
      // Ignore
    }
  }

  /**
   * Call on every frame with current route distance and speed (m/s).
   * Announces the next corner ~3.2 seconds (or 65m–160m) before entry.
   */
  update(route, currentDist, speedMs) {
    if (!this.enabled || !this.supported || !route?.notes?.length) return;

    const leadDist = Math.max(65, Math.min(185, speedMs * 3.4));
    for (let i = 0; i < route.notes.length; i++) {
      const note = route.notes[i];
      if (this.spokenIds.has(note.id)) continue;

      const distToEntry = note.startDist - currentDist;
      if (distToEntry <= leadDist && distToEntry > -10) {
        this.spokenIds.add(note.id);
        const nextNote = route.notes[i + 1] || null;
        const text = formatSpokenNote(note, nextNote, this.lang);
        this.speak(text);
        break;
      }
    }
  }

  speak(text) {
    if (!this.supported || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = this.lang === 'cs' ? 'cs-CZ' : 'en-GB';
      utter.rate = 1.12;
      utter.pitch = 0.98;
      window.speechSynthesis.speak(utter);
    } catch {
      // Speech synthesis may be blocked before user interaction
    }
  }
}
