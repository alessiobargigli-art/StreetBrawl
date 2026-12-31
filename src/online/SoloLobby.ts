import { CHARACTERS, DEFAULT_DIFFICULTY, DIFFICULTIES, type CharacterId, type Difficulty } from '../shared/campaign';

export class SoloLobby {
  constructor(private readonly host: HTMLElement, private readonly onBack: () => void, private readonly onStart: (character: CharacterId, difficulty: Difficulty) => void) {}

  show() {
    const cards = Object.values(CHARACTERS).map(c => `
      <button class="character-card" data-solo-character="${c.id}">
        <strong>${c.name}</strong>
        <span>${c.description}</span>
        <small>VEL ${c.speed} · POT ${c.power} · RES ${c.endurance}</small>
      </button>`).join('');
    const saved = localStorage.getItem('streetbrawl-difficulty');
    let difficulty: Difficulty = saved && Object.prototype.hasOwnProperty.call(DIFFICULTIES, saved) ? saved as Difficulty : DEFAULT_DIFFICULTY;
    const levels = (Object.keys(DIFFICULTIES) as Difficulty[]).map(id => `
      <button data-difficulty="${id}" class="${id === difficulty ? 'primary' : ''}" aria-pressed="${id === difficulty}">${DIFFICULTIES[id].label}</button>`).join('');
    this.host.hidden = false;
    this.host.innerHTML = `
      <div class="panel coop-panel lobby-panel">
        <h2>GIOCA SOLO</h2>
        <p>Scegli il protagonista per la campagna completa a 6 livelli.</p>
        <div class="coop-actions">${levels}</div>
        <div class="characters">${cards}</div>
        <div class="coop-actions"><button id="solo-back">INDIETRO</button></div>
      </div>`;
    this.host.querySelectorAll<HTMLButtonElement>('[data-solo-character]').forEach(button => {
      button.addEventListener('click', () => this.onStart(button.dataset.soloCharacter as CharacterId, difficulty));
    });
    this.host.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach(button => {
      button.addEventListener('click', () => {
        difficulty = button.dataset.difficulty as Difficulty;
        localStorage.setItem('streetbrawl-difficulty', difficulty);
        this.host.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach(other => {
          other.classList.toggle('primary', other === button);
          other.setAttribute('aria-pressed', String(other === button));
        });
      });
    });
    this.host.querySelector('#solo-back')?.addEventListener('click', this.onBack);
  }
}
