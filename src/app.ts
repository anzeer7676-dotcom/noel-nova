import { HandGestureController, type GestureCommand } from './core/hand-gestures';
import { MusicController, TRACKS, type MusicState } from './core/music';
import {
  MAX_PHOTOS,
  PhotoStore,
  preparePhoto,
  type PhotoOrnament,
} from './core/photos';
import {
  AutoQualityGovernor,
  QUALITY_PROFILES,
  isQualityPreference,
  nextLowerTier,
  resolveInitialTier,
  type QualityPreference,
  type QualityTier,
} from './core/quality';
import { getLocalStore, readJson, writeJson, type KeyValueStore } from './core/storage';
import {
  THEMES,
  THEME_IDS,
  isThemeId,
  type ThemeId,
} from './core/themes';
import { GalaxyScene, supportsWebGL } from './scenes/galaxy-scene';

interface WishState {
  to: string;
  message: string;
  from: string;
}

interface SavedState {
  theme: ThemeId;
  greeting: string;
  quality: QualityPreference;
  reducedMotion: boolean;
  sfx: boolean;
  wish: WishState | null;
}

const STORAGE_KEY = 'noel-nova-state-v1';
const DEFAULT_GREETING = 'Merry Christmas';
const DEFAULT_WISH: WishState = {
  to: '远方的你',
  message: '愿所有奔赴，都有星光回应。',
  from: '星河寄信人',
};

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element: ${selector}`);
  return element;
}

function clampText(value: string, fallback: string, maxLength: number): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLength) : fallback;
}

function tierRank(tier: QualityTier): number {
  if (tier === 'low') return 0;
  if (tier === 'medium') return 1;
  return 2;
}

export class NoelNovaApp {
  private readonly app = requiredElement<HTMLElement>('#app');
  private readonly canvas = requiredElement<HTMLCanvasElement>('#scene');
  private readonly intro = requiredElement<HTMLElement>('#intro');
  private readonly enterButton = requiredElement<HTMLButtonElement>('#enter-button');
  private readonly fallback = requiredElement<HTMLElement>('#fallback');
  private readonly greeting = requiredElement<HTMLElement>('#greeting');
  private readonly greetingSubtitle = requiredElement<HTMLElement>('#greeting-subtitle');
  private readonly greetingInput = requiredElement<HTMLInputElement>('#greeting-input');
  private readonly sceneStatus = requiredElement<HTMLElement>('#scene-status');
  private readonly modeButton = requiredElement<HTMLButtonElement>('#mode-toggle');
  private readonly modeLabel = requiredElement<HTMLElement>('#mode-label');
  private readonly fireworksButton = requiredElement<HTMLButtonElement>('#fireworks-show');
  private readonly photoButton = requiredElement<HTMLButtonElement>('#photo-action');
  private readonly photoCountLabel = requiredElement<HTMLElement>('#photo-count-label');
  private readonly photoBadge = requiredElement<HTMLElement>('#photo-badge');
  private readonly wishButton = requiredElement<HTMLButtonElement>('#wish-action');
  private readonly wishCard = requiredElement<HTMLElement>('#wish-card');
  private readonly wishCardTo = requiredElement<HTMLElement>('#wish-card-to');
  private readonly wishCardMessage = requiredElement<HTMLElement>('#wish-card-message');
  private readonly wishCardFrom = requiredElement<HTMLElement>('#wish-card-from');
  private readonly themeOptions = requiredElement<HTMLElement>('#theme-options');
  private readonly musicPlayer = requiredElement<HTMLElement>('.music-player');
  private readonly trackTitle = requiredElement<HTMLElement>('#track-title');
  private readonly musicPlay = requiredElement<HTMLButtonElement>('#music-play');
  private readonly musicNext = requiredElement<HTMLButtonElement>('#music-next');
  private readonly soundToggle = requiredElement<HTMLButtonElement>('#sound-toggle');
  private readonly settingsToggle = requiredElement<HTMLButtonElement>('#settings-toggle');
  private readonly settingsPanel = requiredElement<HTMLElement>('#settings-panel');
  private readonly qualitySelect = requiredElement<HTMLSelectElement>('#quality-select');
  private readonly motionToggle = requiredElement<HTMLInputElement>('#motion-toggle');
  private readonly sfxToggle = requiredElement<HTMLInputElement>('#sfx-toggle');
  private readonly gestureToggle = requiredElement<HTMLButtonElement>('#gesture-toggle');
  private readonly photoPanel = requiredElement<HTMLElement>('#photo-panel');
  private readonly photoGrid = requiredElement<HTMLElement>('#photo-grid');
  private readonly photoInput = requiredElement<HTMLInputElement>('#photo-input');
  private readonly photoUpload = requiredElement<HTMLButtonElement>('#photo-upload');
  private readonly photoClear = requiredElement<HTMLButtonElement>('#photo-clear');
  private readonly photoStatus = requiredElement<HTMLElement>('#photo-status');
  private readonly wishPanel = requiredElement<HTMLElement>('#wish-panel');
  private readonly wishForm = requiredElement<HTMLFormElement>('#wish-form');
  private readonly wishTo = requiredElement<HTMLInputElement>('#wish-to');
  private readonly wishMessage = requiredElement<HTMLTextAreaElement>('#wish-message');
  private readonly wishFrom = requiredElement<HTMLInputElement>('#wish-from');
  private readonly lightbox = requiredElement<HTMLElement>('#lightbox');
  private readonly lightboxImage = requiredElement<HTMLImageElement>('#lightbox-image');
  private readonly lightboxCaption = requiredElement<HTMLElement>('#lightbox-caption');
  private readonly fullscreenButton = requiredElement<HTMLButtonElement>('#fullscreen-toggle');
  private readonly uiRestore = requiredElement<HTMLButtonElement>('#ui-restore');
  private readonly cursorAura = requiredElement<HTMLElement>('#cursor-aura');
  private readonly toast = requiredElement<HTMLElement>('#toast');
  private readonly gesturePreview = requiredElement<HTMLElement>('#gesture-preview');
  private readonly gestureCanvas = requiredElement<HTMLCanvasElement>('#gesture-canvas');
  private readonly gestureVideo = requiredElement<HTMLVideoElement>('#gesture-video');
  private readonly gestureLabel = requiredElement<HTMLElement>('#gesture-label');

  private readonly store: KeyValueStore | null = getLocalStore();
  private readonly music: MusicController;
  private readonly photoStore = new PhotoStore();
  private readonly qualityGovernor = new AutoQualityGovernor();
  private readonly mobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
  private saved: SavedState;
  private theme: ThemeId;
  private qualityPreference: QualityPreference;
  private tier: QualityTier;
  private reducedMotion: boolean;
  private wish: WishState | null;
  private photos: PhotoOrnament[] = [];
  private scene: GalaxyScene | null = null;
  private gestureController: HandGestureController | null = null;
  private gestureActive = false;
  private toastTimer = 0;
  private fireworksTimer = 0;
  private lastError = '';
  private entered = false;

  constructor() {
    const stored = readJson<Partial<SavedState>>(this.store, STORAGE_KEY, {});
    this.theme = typeof stored.theme === 'string' && isThemeId(stored.theme) ? stored.theme : 'emerald';
    this.qualityPreference = typeof stored.quality === 'string' && isQualityPreference(stored.quality) ? stored.quality : 'auto';
    this.reducedMotion = stored.reducedMotion === true || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.wish = stored.wish && typeof stored.wish.message === 'string' ? stored.wish : null;
    this.saved = {
      theme: this.theme,
      greeting: typeof stored.greeting === 'string' ? clampText(stored.greeting, DEFAULT_GREETING, 32) : DEFAULT_GREETING,
      quality: this.qualityPreference,
      reducedMotion: this.reducedMotion,
      sfx: stored.sfx !== false,
      wish: this.wish,
    };
    this.tier = resolveInitialTier(this.qualityPreference, this.mobile);
    this.music = new MusicController((state) => this.updateMusicUI(state));

    this.applyThemeToDom();
    this.applySavedCopy();
    this.renderThemeOptions();
    this.bindEvents();
    this.initializeScene();
    this.updatePhotosUI();
    void this.restorePhotos();
  }

  private initializeScene(): void {
    if (!supportsWebGL()) {
      this.showFallback();
      return;
    }
    try {
      this.scene = new GalaxyScene({
        canvas: this.canvas,
        tier: this.tier,
        mobile: this.mobile,
        reducedMotion: this.reducedMotion,
        onPhotoClick: (photoId) => {
          this.openLightbox(photoId);
          this.music.playSpark(0.7);
        },
        onSceneBurst: () => {
          this.music.playSpark(0.55);
        },
        onFrame: (frameMs) => {
          this.scene?.setAudioLevels(this.music.sampleLevels(performance.now() / 1000));
          if (this.qualityPreference === 'auto' && this.entered) {
            const suggested = this.qualityGovernor.observe(frameMs);
            if (suggested && tierRank(suggested) < tierRank(this.tier)) {
              const nextTier = nextLowerTier(this.tier);
              this.applyTier(nextTier);
            }
          }
        },
      });
      this.scene.setTheme(THEMES[this.theme]);
      this.scene.setReducedMotion(this.reducedMotion);
      this.scene.start();
      this.updateSceneStatus();
    } catch {
      this.scene = null;
      this.showFallback();
    }
  }

  private showFallback(): void {
    this.fallback.hidden = false;
    this.intro.hidden = true;
    this.app.classList.remove('is-intro');
  }

  private bindEvents(): void {
    this.enterButton.addEventListener('click', () => void this.enterExperience());

    this.musicPlay.addEventListener('click', () => void this.toggleMusic());
    this.soundToggle.addEventListener('click', () => void this.toggleMusic());
    this.musicNext.addEventListener('click', () => void this.nextTrack());

    this.modeButton.addEventListener('click', () => this.toggleMode());
    this.fireworksButton.addEventListener('click', () => this.playFireworksShow());
    this.photoButton.addEventListener('click', () => this.openPanel(this.photoPanel));
    this.wishButton.addEventListener('click', () => this.openWishPanel());
    requiredElement<HTMLButtonElement>('#edit-greeting').addEventListener('click', () => this.openWishPanel(true));
    requiredElement<HTMLButtonElement>('#wish-card-edit').addEventListener('click', () => this.openWishPanel());

    this.themeOptions.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-theme-id]');
      const id = target?.dataset.themeId;
      if (id && isThemeId(id)) this.setTheme(id);
    });

    this.greeting.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.greeting.blur();
      }
      if (event.key === 'Escape') {
        this.greeting.textContent = this.saved.greeting;
        this.greeting.blur();
      }
    });
    this.greeting.addEventListener('blur', () => this.commitGreeting());

    this.settingsToggle.addEventListener('click', () => this.togglePanel(this.settingsPanel));
    document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.close;
        const panel = id ? document.getElementById(id) : null;
        if (panel) this.closePanel(panel);
      });
    });
    [this.settingsPanel, this.photoPanel, this.wishPanel].forEach((panel) => {
      panel.addEventListener('pointerdown', (event) => {
        if (event.target === panel) this.closePanel(panel);
      });
    });

    this.qualitySelect.addEventListener('change', () => {
      if (!isQualityPreference(this.qualitySelect.value)) return;
      this.qualityPreference = this.qualitySelect.value;
      this.saved.quality = this.qualityPreference;
      const nextTier = resolveInitialTier(this.qualityPreference, this.mobile);
      this.applyTier(nextTier);
      this.persist();
      this.showToast(this.qualityPreference === 'auto' ? '已开启自动电影级画质' : `画质已切换为${QUALITY_PROFILES[nextTier].label}`);
    });
    this.motionToggle.addEventListener('change', () => {
      this.reducedMotion = this.motionToggle.checked;
      this.saved.reducedMotion = this.reducedMotion;
      this.scene?.setReducedMotion(this.reducedMotion);
      this.persist();
    });
    this.sfxToggle.addEventListener('change', () => {
      this.saved.sfx = this.sfxToggle.checked;
      this.music.setSfxEnabled(this.saved.sfx);
      this.persist();
    });
    this.gestureToggle.addEventListener('click', () => void this.toggleGesture());

    this.photoUpload.addEventListener('click', () => this.photoInput.click());
    this.photoInput.addEventListener('change', () => void this.handlePhotoFiles());
    this.photoClear.addEventListener('click', () => void this.clearPhotos());
    this.photoGrid.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const removeButton = target.closest<HTMLButtonElement>('[data-remove-photo]');
      if (removeButton?.dataset.removePhoto) {
        void this.removePhoto(removeButton.dataset.removePhoto);
        return;
      }
      const image = target.closest<HTMLImageElement>('[data-photo-id]');
      if (image?.dataset.photoId) this.openLightbox(image.dataset.photoId);
    });

    this.wishForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitWish();
    });
    requiredElement<HTMLButtonElement>('#lightbox-close').addEventListener('click', () => this.closeLightbox());
    this.lightbox.addEventListener('click', (event) => {
      if (event.target === this.lightbox) this.closeLightbox();
    });

    this.fullscreenButton.addEventListener('click', () => void this.toggleFullscreen());
    document.addEventListener('fullscreenchange', () => this.updateFullscreenLabel());
    this.uiRestore.addEventListener('click', () => this.setUiHidden(false));
    window.addEventListener('keydown', (event) => this.handleKeyboard(event));

    window.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      this.app.classList.add('has-pointer');
      this.cursorAura.style.transform = `translate3d(${event.clientX - 110}px, ${event.clientY - 110}px, 0)`;
    });
    window.addEventListener('pointerdown', () => {
      void this.music.unlock();
    }, { once: true });

    document.addEventListener('visibilitychange', () => {
      if (!this.scene) return;
      if (document.hidden) this.scene.stop();
      else {
        this.scene.start();
        this.music.setSfxEnabled(this.saved.sfx);
      }
    });
  }

  private async enterExperience(): Promise<void> {
    if (this.entered) return;
    this.entered = true;
    this.enterButton.disabled = true;
    this.enterButton.querySelector('span')!.textContent = '正在点亮';
    this.app.classList.remove('is-intro');
    this.scene?.playIntro();
    const musicStarted = await this.music.play();
    window.setTimeout(() => {
      this.showToast(musicStarted ? '星河已点亮 · 音乐将随灯光呼吸' : '星河已点亮 · 点击音乐按钮开启声音');
    }, 900);
    window.setTimeout(() => {
      this.showToast('点击夜空放出星火 · 拖拽旋转整片宇宙');
    }, 3900);
  }

  private applyThemeToDom(): void {
    const theme = THEMES[this.theme];
    this.app.dataset.theme = theme.id;
    this.app.style.setProperty('--accent', theme.accent);
    this.app.style.setProperty('--accent-two', theme.accentTwo);
  }

  private applySavedCopy(): void {
    this.greeting.textContent = this.saved.greeting;
    this.greetingInput.value = this.saved.greeting;
    this.qualitySelect.value = this.qualityPreference;
    this.motionToggle.checked = this.reducedMotion;
    this.sfxToggle.checked = this.saved.sfx;
    this.music.setSfxEnabled(this.saved.sfx);
    this.renderWish();
  }

  private renderThemeOptions(): void {
    this.themeOptions.replaceChildren();
    for (const id of THEME_IDS) {
      const theme = THEMES[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'theme-swatch';
      button.dataset.themeId = id;
      button.dataset.label = `${theme.name} · ${theme.caption}`;
      button.style.setProperty('--swatch', theme.swatch);
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-label', theme.name);
      button.setAttribute('aria-checked', String(id === this.theme));
      this.themeOptions.append(button);
    }
  }

  private setTheme(id: ThemeId): void {
    if (id === this.theme) return;
    this.theme = id;
    this.saved.theme = id;
    this.applyThemeToDom();
    this.scene?.setTheme(THEMES[id]);
    this.themeOptions.querySelectorAll<HTMLButtonElement>('.theme-swatch').forEach((button) => {
      button.setAttribute('aria-checked', String(button.dataset.themeId === id));
    });
    this.persist();
    this.showToast(`星河已换成「${THEMES[id].name}」`);
    this.music.playSpark(0.45);
  }

  private commitGreeting(): void {
    const next = clampText(this.greeting.textContent ?? '', DEFAULT_GREETING, 32);
    this.greeting.textContent = next;
    this.saved.greeting = next;
    this.greetingInput.value = next;
    this.persist();
  }

  private toggleMode(): void {
    if (!this.scene) return;
    const next = this.scene.toggleMode();
    this.updateModeUI(next);
    this.flash();
    this.music.playSpark(0.9);
    this.showToast(next === 'scatter' ? '引力释放 · 星河正在散开' : '星轨归位 · 圣诞树正在聚合');
  }

  private setModeFromGesture(mode: 'tree' | 'scatter'): void {
    if (!this.scene || this.scene.getMode() === mode) return;
    this.scene.setMode(mode);
    this.updateModeUI(mode);
    this.flash();
    this.music.playSpark(0.9);
  }

  private updateModeUI(mode: 'tree' | 'scatter'): void {
    const scattered = mode === 'scatter';
    this.modeLabel.textContent = scattered ? '聚合成树' : '星云散开';
    this.modeButton.classList.toggle('is-active', scattered);
    this.modeButton.setAttribute('aria-pressed', String(scattered));
  }

  private playFireworksShow(): void {
    if (!this.scene) return;
    window.clearTimeout(this.fireworksTimer);
    this.scene.triggerFireworksShow();
    this.music.playSpark(1.2);
    this.flash();
    this.fireworksButton.classList.add('is-active');
    this.fireworksButton.querySelector('strong')!.textContent = '烟花绽放中';
    this.fireworksTimer = window.setTimeout(() => {
      this.fireworksButton.classList.remove('is-active');
      this.fireworksButton.querySelector('strong')!.textContent = '烟花秀';
    }, 5200);
    this.showToast('十四连发烟花已升空');
  }

  private async toggleMusic(): Promise<void> {
    await this.music.toggle();
  }

  private async nextTrack(): Promise<void> {
    await this.music.next();
    if (!this.music.getState().enabled) {
      await this.music.play();
    }
  }

  private updateMusicUI(state: MusicState): void {
    const playing = state.enabled;
    this.musicPlayer.classList.toggle('is-playing', playing);
    this.musicPlayer.classList.toggle('is-loading', state.loading);
    this.musicPlay.setAttribute('aria-label', playing ? '暂停圣诞音乐' : '播放圣诞音乐');
    this.soundToggle.setAttribute('aria-pressed', String(playing));
    this.soundToggle.setAttribute('aria-label', playing ? '暂停圣诞音乐' : '播放圣诞音乐');
    const track = this.music.getState().trackIndex;
    this.trackTitle.textContent = TRACKS[track]?.title ?? 'Jingle Bells';
    if (state.error && state.error !== this.lastError) {
      this.lastError = state.error;
      this.showToast(state.error);
    }
    if (!state.error) this.lastError = '';
  }

  private togglePanel(panel: HTMLElement): void {
    if (panel.hidden) this.openPanel(panel);
    else this.closePanel(panel);
  }

  private openPanel(panel: HTMLElement): void {
    [this.settingsPanel, this.photoPanel, this.wishPanel].forEach((item) => {
      if (item !== panel) this.closePanel(item);
    });
    panel.hidden = false;
    this.settingsToggle.setAttribute('aria-expanded', String(panel === this.settingsPanel));
    const focusTarget = panel.querySelector<HTMLElement>('button, input, textarea, select');
    window.setTimeout(() => focusTarget?.focus(), 20);
  }

  private closePanel(panel: HTMLElement): void {
    panel.hidden = true;
    if (panel === this.settingsPanel) this.settingsToggle.setAttribute('aria-expanded', 'false');
  }

  private openWishPanel(focusGreeting = false): void {
    const wish = this.wish ?? DEFAULT_WISH;
    this.wishTo.value = wish.to;
    this.wishMessage.value = wish.message;
    this.wishFrom.value = wish.from;
    this.greetingInput.value = this.saved.greeting;
    this.openPanel(this.wishPanel);
    if (focusGreeting) window.setTimeout(() => this.greetingInput.focus(), 60);
  }

  private submitWish(): void {
    const wish: WishState = {
      to: clampText(this.wishTo.value, '远方的你', 28),
      message: this.wishMessage.value.replace(/\s+/g, ' ').trim().slice(0, 120) || DEFAULT_WISH.message,
      from: clampText(this.wishFrom.value, '星河寄信人', 20),
    };
    this.wish = wish;
    this.saved.wish = wish;
    this.saved.greeting = clampText(this.greetingInput.value, DEFAULT_GREETING, 32);
    this.greeting.textContent = this.saved.greeting;
    this.persist();
    this.renderWish();
    this.closePanel(this.wishPanel);
    this.scene?.triggerWishBurst();
    this.music.playSpark(1.1);
    this.flash();
    this.showToast('心愿已升入星轨 · 整棵圣诞树正在回应');
  }

  private renderWish(): void {
    if (!this.wish) {
      this.wishCard.hidden = true;
      this.greetingSubtitle.textContent = '愿所有遥远的心愿，都在今夜抵达。';
      return;
    }
    this.wishCard.hidden = false;
    this.wishCardTo.textContent = `TO · ${this.wish.to}`;
    this.wishCardMessage.textContent = this.wish.message;
    this.wishCardFrom.textContent = `— ${this.wish.from}`;
    this.greetingSubtitle.textContent = `${this.wish.message}`;
  }

  private async restorePhotos(): Promise<void> {
    const ready = await this.photoStore.init();
    if (!ready) {
      this.photoStatus.textContent = '当前浏览器无法持久保存照片，仍可在本次浏览中上传。';
      return;
    }
    this.photos = await this.photoStore.list();
    this.updatePhotosUI();
    await this.scene?.setPhotos(this.photos);
  }

  private async handlePhotoFiles(): Promise<void> {
    const files = [...(this.photoInput.files ?? [])];
    this.photoInput.value = '';
    if (files.length === 0) return;
    await this.photoStore.init();

    const remaining = MAX_PHOTOS - this.photos.length;
    if (remaining <= 0) {
      this.photoStatus.textContent = `星轨已满，最多悬挂 ${MAX_PHOTOS} 张照片。`;
      return;
    }
    const selected = files.slice(0, remaining);
    this.photoStatus.textContent = '正在把回忆挂上星轨…';
    let successCount = 0;

    for (const file of selected) {
      try {
        const photo = await preparePhoto(file);
        this.photos.push(photo);
        await this.photoStore.put(photo);
        successCount += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : '照片读取失败';
        this.photoStatus.textContent = `${file.name}：${message}`;
      }
    }

    this.updatePhotosUI();
    await this.scene?.setPhotos(this.photos);
    if (successCount > 0) {
      this.photoStatus.textContent = `已点亮 ${successCount} 张回忆，点击树上的挂件可放大。`;
      this.showToast(`${successCount} 张照片已加入圣诞树星轨`);
      this.music.playSpark(0.8);
    }
    if (files.length > remaining) {
      this.photoStatus.textContent = `本次只加入了前 ${remaining} 张，星轨上限为 ${MAX_PHOTOS} 张。`;
    }
  }

  private async removePhoto(id: string): Promise<void> {
    this.photos = this.photos.filter((photo) => photo.id !== id);
    await this.photoStore.remove(id);
    this.updatePhotosUI();
    await this.scene?.setPhotos(this.photos);
    this.photoStatus.textContent = '已从星轨移除这张照片。';
  }

  private async clearPhotos(): Promise<void> {
    this.photos = [];
    await this.photoStore.clear();
    this.updatePhotosUI();
    await this.scene?.setPhotos([]);
    this.photoStatus.textContent = '照片星轨已清空。';
  }

  private updatePhotosUI(): void {
    this.photoGrid.replaceChildren();
    for (const photo of this.photos) {
      const item = document.createElement('div');
      item.className = 'photo-thumb';
      const image = document.createElement('img');
      image.src = photo.dataUrl;
      image.alt = photo.name;
      image.dataset.photoId = photo.id;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.removePhoto = photo.id;
      remove.setAttribute('aria-label', `移除 ${photo.name}`);
      remove.textContent = '×';
      item.append(image, remove);
      this.photoGrid.append(item);
    }
    const count = this.photos.length;
    this.photoBadge.hidden = count === 0;
    this.photoBadge.textContent = String(count);
    this.photoCountLabel.textContent = count === 0 ? '放入你的回忆' : `${count} 张回忆正在公转`;
    this.photoClear.disabled = count === 0;
  }

  private openLightbox(photoId: string): void {
    const photo = this.photos.find((item) => item.id === photoId);
    if (!photo) return;
    this.lightboxImage.src = photo.dataUrl;
    this.lightboxImage.alt = photo.name;
    this.lightboxCaption.textContent = `MEMORY ORBIT · ${photo.name}`;
    this.lightbox.hidden = false;
    requiredElement<HTMLButtonElement>('#lightbox-close').focus();
  }

  private closeLightbox(): void {
    this.lightbox.hidden = true;
  }

  private applyTier(nextTier: QualityTier): void {
    if (nextTier === this.tier && this.scene) return;
    this.tier = nextTier;
    this.scene?.setQuality(nextTier);
    this.updateSceneStatus();
    if (this.qualityPreference === 'auto') {
      this.qualitySelect.value = 'auto';
    }
  }

  private updateSceneStatus(): void {
    const count = this.scene?.getParticleCount() ?? 0;
    this.sceneStatus.textContent = `${count.toLocaleString()} 颗星正在呼吸`;
  }

  private async toggleGesture(): Promise<void> {
    if (this.gestureActive) {
      this.gestureController?.stop();
      this.gestureController = null;
      this.gestureActive = false;
      this.gesturePreview.hidden = true;
      this.gestureToggle.textContent = '开启';
      this.gestureToggle.setAttribute('aria-pressed', 'false');
      this.scene?.clearGestureAim();
      return;
    }

    this.gesturePreview.hidden = false;
    this.gestureLabel.textContent = '正在下载手势模型…';
    this.gestureToggle.textContent = '准备中';
    this.gestureToggle.disabled = true;
    let controller: HandGestureController | null = null;
    try {
      controller = new HandGestureController(this.gestureVideo, this.gestureCanvas, {
        onCommand: (command) => this.handleGestureCommand(command),
        onAim: (x, y, pinching) => this.scene?.setGestureAim(x, y, pinching),
        onLabel: (label) => {
          this.gestureLabel.textContent = label;
        },
      });
      await controller.start();
      this.gestureController = controller;
      this.gestureActive = true;
      this.gestureToggle.textContent = '关闭';
      this.gestureToggle.setAttribute('aria-pressed', 'true');
      this.gestureToggle.disabled = false;
      this.showToast('摄像头手势已开启 · 张掌、握拳或三指');
    } catch {
      controller?.stop();
      this.gesturePreview.hidden = true;
      this.gestureActive = false;
      this.gestureController = null;
      this.gestureToggle.textContent = '开启';
      this.gestureToggle.setAttribute('aria-pressed', 'false');
      this.gestureToggle.disabled = false;
      this.showToast('手势暂不可用，请检查摄像头权限或网络');
    }
  }

  private handleGestureCommand(command: GestureCommand): void {
    if (command === 'scatter') this.setModeFromGesture('scatter');
    if (command === 'tree') this.setModeFromGesture('tree');
    if (command === 'fireworks') this.playFireworksShow();
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      this.showToast('当前浏览器没有允许进入全屏');
    }
  }

  private updateFullscreenLabel(): void {
    const active = Boolean(document.fullscreenElement);
    this.fullscreenButton.setAttribute('aria-label', active ? '退出全屏' : '进入全屏');
    this.fullscreenButton.title = active ? '退出全屏 (F)' : '全屏 (F)';
  }

  private setUiHidden(hidden: boolean): void {
    this.app.classList.toggle('ui-hidden', hidden);
    this.uiRestore.hidden = !hidden;
    if (hidden) this.showToast('界面已收起 · 按 H 重新展开');
  }

  private handleKeyboard(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const editing = target?.matches('input, textarea, [contenteditable="true"]') ?? false;
    if (editing && event.key !== 'Escape') return;

    if (event.key === 'Escape') {
      if (!this.lightbox.hidden) this.closeLightbox();
      else {
        [this.settingsPanel, this.photoPanel, this.wishPanel].forEach((panel) => this.closePanel(panel));
      }
      this.greeting.blur();
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      if (!this.scene) return;
      const enabled = !this.scene.isAutoRotate();
      this.scene.setAutoRotate(enabled);
      this.showToast(enabled ? '自动旋转已恢复' : '星河已暂停旋转');
      return;
    }

    const key = event.key.toLowerCase();
    if (key === 'x') this.toggleMode();
    if (key === 'f') void this.toggleFullscreen();
    if (key === 'm') void this.toggleMusic();
    if (key === 'n') void this.nextTrack();
    if (key === 'g') this.playFireworksShow();
    if (key === 'r') {
      this.scene?.resetView();
      this.showToast('镜头已回到星河中央');
    }
    if (key === 'p') this.openPanel(this.photoPanel);
    if (key === 'h') this.setUiHidden(!this.app.classList.contains('ui-hidden'));
    const number = Number(event.key);
    if (number >= 1 && number <= THEME_IDS.length) {
      const themeId = THEME_IDS[number - 1];
      if (themeId) this.setTheme(themeId);
    }
  }

  private flash(): void {
    this.app.classList.remove('is-flashing');
    void this.app.offsetWidth;
    this.app.classList.add('is-flashing');
    window.setTimeout(() => this.app.classList.remove('is-flashing'), 850);
  }

  private showToast(message: string): void {
    window.clearTimeout(this.toastTimer);
    this.toast.textContent = message;
    this.toast.classList.add('is-visible');
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('is-visible'), 2800);
  }

  private persist(): void {
    writeJson(this.store, STORAGE_KEY, this.saved);
  }
}
