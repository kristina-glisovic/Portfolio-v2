  (function () {
    'use strict';

    const rootEl = document.documentElement;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const compactMotionQuery = window.matchMedia('(max-width: 980px)');
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    const lowPowerConnection = Boolean(connection?.saveData)
      || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType || '');
    const lowSpecDevice = (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4)
      || (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 6);
    const runtimePerformanceMode = false;

    const bindMediaChange = (target, handler) => {
      if (!target || typeof handler !== 'function') return;

      if (typeof target.addEventListener === 'function') {
        target.addEventListener('change', handler);
      } else if (typeof target.addListener === 'function') {
        target.addListener(handler);
      }
    };

    const isPerformanceMode = () => (
      runtimePerformanceMode
      || prefersReducedMotion.matches
      || compactMotionQuery.matches
      || lowPowerConnection
      || lowSpecDevice
    );

    const syncPerformanceMode = () => {
      rootEl.classList.toggle('performance-mode', isPerformanceMode());
    };

    syncPerformanceMode();
    bindMediaChange(prefersReducedMotion, syncPerformanceMode);
    bindMediaChange(compactMotionQuery, syncPerformanceMode);

    if (connection) {
      bindMediaChange(connection, syncPerformanceMode);
    }

    const shopifyHero = document.querySelector('.shopify-hero-layout');
    if (shopifyHero) {
      const brand = shopifyHero.querySelector('.shopify-hero-mark');
      const preview = shopifyHero.querySelector('.shopify-hero-visual');
      const mobileHero = window.matchMedia('(max-width: 700px)');
      if (brand && preview) {
        const syncHeroOrder = () => {
          const focused = document.activeElement;
          if (mobileHero.matches) {
            brand.after(preview);
          } else {
            shopifyHero.append(preview);
          }
          if (preview.contains(focused)) focused.focus({ preventScroll: true });
        };

        if (mobileHero.matches) syncHeroOrder();
        bindMediaChange(mobileHero, syncHeroOrder);
      }
    }

    document.querySelectorAll('.service-offer-toggle').forEach(button => {
      button.addEventListener('click', () => {
        const isExpanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!isExpanded));
      });
      button.hidden = false;
    });

    const projectGallery = document.querySelector('[data-project-gallery]');
    const galleryLinks = [...(projectGallery?.querySelectorAll('.web-gallery-image') || [])];
    const galleryDialog = projectGallery?.querySelector('.web-gallery-dialog');
    const galleryStage = projectGallery?.querySelector('.web-gallery-stage');
    const swipeGallery = projectGallery?.querySelector('.web-gallery-grid');
    if (swipeGallery && galleryLinks.length > 1) {
      const cards = [...swipeGallery.children];
      const mobileGallery = matchMedia('(max-width: 767px)');
      const pagination = document.createElement('div');
      pagination.className = 'web-gallery-pagination';
      pagination.setAttribute('role', 'group');
      pagination.setAttribute('aria-labelledby', projectGallery.getAttribute('aria-labelledby'));
      let currentIndex = 0;
      let pendingFrame = 0;

      const dots = cards.map((card, index) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.setAttribute('aria-label', `${index + 1} / ${cards.length} – ${galleryLinks[index].dataset.galleryTitle}`);
        dot.setAttribute('aria-controls', card.id);
        dot.addEventListener('click', () => {
          const viewport = swipeGallery.getBoundingClientRect();
          const slide = card.getBoundingClientRect();
          const distance = index === cards.length - 1 ? slide.right - viewport.right : slide.left - viewport.left;
          swipeGallery.scrollBy({ left: distance, behavior: prefersReducedMotion.matches ? 'instant' : 'smooth' });
        });
        return dot;
      });

      const updatePagination = () => {
        pendingFrame = 0;
        const viewport = swipeGallery.getBoundingClientRect();
        let nextIndex = 0;
        let greatestOverlap = 0;
        cards.forEach((card, index) => {
          const slide = card.getBoundingClientRect();
          const overlap = Math.min(viewport.right, slide.right) - Math.max(viewport.left, slide.left);
          if (overlap > greatestOverlap) {
            greatestOverlap = overlap;
            nextIndex = index;
          }
        });
        if (nextIndex === currentIndex) return;
        dots[currentIndex].removeAttribute('aria-current');
        dots[nextIndex].setAttribute('aria-current', 'true');
        currentIndex = nextIndex;
      };

      const schedulePaginationUpdate = () => {
        if (mobileGallery.matches && !pendingFrame) pendingFrame = requestAnimationFrame(updatePagination);
      };
      dots[currentIndex].setAttribute('aria-current', 'true');
      pagination.append(...dots);
      swipeGallery.after(pagination);
      swipeGallery.addEventListener('scroll', schedulePaginationUpdate, { passive: true });
      window.addEventListener('resize', schedulePaginationUpdate);
      schedulePaginationUpdate();
    }

    if (galleryLinks.length && typeof galleryDialog?.showModal === 'function') {
      const image = galleryDialog.querySelector('.web-gallery-full');
      const title = galleryDialog.querySelector('[data-gallery-caption]');
      const count = galleryDialog.querySelector('.web-gallery-count');
      const strip = galleryDialog.querySelector('.web-gallery-thumbnails');
      let selected = 0;
      let opener;
      let swipeStart;

      const thumbnails = galleryLinks.map((link, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', link.dataset.galleryTitle);
        const thumbnail = document.createElement('img');
        thumbnail.alt = '';
        thumbnail.loading = 'lazy';
        thumbnail.decoding = 'async';
        thumbnail.src = link.href;
        button.append(thumbnail);
        button.addEventListener('click', () => showGalleryImage(index));
        return button;
      });
      strip.append(...thumbnails);

      function showGalleryImage(index) {
        thumbnails[selected].removeAttribute('aria-current');
        selected = (index + galleryLinks.length) % galleryLinks.length;
        thumbnails[selected].setAttribute('aria-current', 'true');
        const link = galleryLinks[selected];
        const thumbnail = link.querySelector('img');
        image.alt = thumbnail.alt;
        image.width = Number(thumbnail.getAttribute('width'));
        image.height = Number(thumbnail.getAttribute('height'));
        image.src = link.href;
        title.textContent = link.dataset.galleryTitle;
        count.textContent = `${selected + 1} / ${galleryLinks.length}`;
      }

      const openGallery = (event, index) => {
        if (!Number.isInteger(index) || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        opener = event.currentTarget;
        showGalleryImage(index);
        galleryDialog.showModal();
      };
      const bindGalleryOpener = (link, index) => {
        link.setAttribute('aria-haspopup', 'dialog');
        link.addEventListener('click', event => openGallery(event, index));
      };
      galleryLinks.forEach(bindGalleryOpener);
      document.querySelectorAll('a[data-gallery-open]').forEach(link => {
        const index = galleryLinks.findIndex(chapterLink => chapterLink.href === link.href);
        if (index !== -1) bindGalleryOpener(link, index);
      });
      galleryStage?.setAttribute('aria-haspopup', 'dialog');
      galleryStage?.addEventListener('click', event => openGallery(event, Number(galleryStage.dataset.imageIndex)));
      galleryDialog.querySelectorAll('[data-gallery-step]').forEach(button => {
        button.addEventListener('click', () => showGalleryImage(selected + Number(button.dataset.galleryStep)));
      });
      galleryDialog.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        showGalleryImage(selected + (event.key === 'ArrowLeft' ? -1 : 1));
      });
      image.addEventListener('touchstart', event => {
        swipeStart = event.touches.length === 1 ? event.touches[0] : undefined;
      }, { passive: true });
      image.addEventListener('touchend', event => {
        if (!swipeStart) return;
        const start = swipeStart;
        swipeStart = undefined;
        if (event.touches.length || event.changedTouches.length !== 1) return;
        const end = event.changedTouches[0];
        const x = end.clientX - start.clientX;
        const y = end.clientY - start.clientY;
        if (Math.abs(x) >= 42 && Math.abs(x) > Math.abs(y) * 1.5) {
          showGalleryImage(selected + (x < 0 ? 1 : -1));
        }
      }, { passive: true });
      image.addEventListener('touchcancel', () => { swipeStart = undefined; });
      galleryDialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));
    }

    if (galleryStage && galleryLinks.length && 'IntersectionObserver' in window) {
      const layout = projectGallery.querySelector('.web-gallery-layout');
      const chapters = galleryLinks.map(link => link.closest('.web-work-item'));
      const stickyQuery = matchMedia('(min-width: 1050px) and (min-height: 680px) and (prefers-reduced-motion: no-preference)');
      let galleryInView = false;
      let activeChapter = -1;
      let pendingFrame = 0;

      const updateGallery = () => {
        pendingFrame = 0;
        if (!galleryInView || !stickyQuery.matches) return;

        const readingLine = Math.min(window.innerHeight * .42, 320);
        const nextChapter = chapters.reduce((current, chapter, index) => (
          chapter.getBoundingClientRect().top <= readingLine ? index : current
        ), 0);
        if (activeChapter === nextChapter) return;

        const previousChapter = activeChapter;
        chapters[activeChapter]?.classList.remove('is-current');
        activeChapter = nextChapter;
        chapters[activeChapter].classList.add('is-current');

        const link = galleryLinks[nextChapter];
        const source = link.querySelector('img');
        const preview = new Image(Number(source.getAttribute('width')), Number(source.getAttribute('height')));
        preview.alt = '';
        preview.src = link.href;
        preview.decode().then(() => {
          if (activeChapter !== nextChapter || !stickyQuery.matches) return;
          const outgoing = galleryStage.lastElementChild;
          galleryStage.href = link.href;
          galleryStage.setAttribute('aria-label', link.getAttribute('aria-label'));
          galleryStage.dataset.imageIndex = String(nextChapter);
          galleryStage.replaceChildren(preview);
          if (outgoing && !isPerformanceMode() && typeof preview.animate === 'function') {
            outgoing.getAnimations().forEach(animation => animation.cancel());
            galleryStage.prepend(outgoing);
            const transition = preview.animate(
              [
                { clipPath: nextChapter > previousChapter ? 'inset(100% 0 0)' : 'inset(0 0 100%)' },
                { clipPath: 'inset(0)' }
              ],
              { duration: 520, easing: 'cubic-bezier(.22, 1, .36, 1)' }
            );
            transition.finished.then(() => outgoing.remove(), () => outgoing.remove());
          }
        }).catch(() => {});
      };

      const requestGalleryUpdate = () => {
        if (galleryInView && stickyQuery.matches && !pendingFrame) pendingFrame = requestAnimationFrame(updateGallery);
      };
      const syncGalleryLayout = () => {
        layout.classList.toggle('has-sticky-gallery', stickyQuery.matches);
        if (!stickyQuery.matches) {
          chapters[activeChapter]?.classList.remove('is-current');
          activeChapter = -1;
        }
        requestGalleryUpdate();
      };

      new IntersectionObserver(([entry]) => {
        galleryInView = entry.isIntersecting;
        requestGalleryUpdate();
      }).observe(layout);
      bindMediaChange(stickyQuery, syncGalleryLayout);
      window.addEventListener('scroll', requestGalleryUpdate, { passive: true });
      window.addEventListener('resize', requestGalleryUpdate);
      projectGallery.addEventListener('focusin', requestGalleryUpdate);
      syncGalleryLayout();
    }

    const observeReadingProgress = (section, update) => {
      if (!('IntersectionObserver' in window)) return;

      let inView = false;
      let frame = 0;

      const requestUpdate = () => {
        if (!inView || prefersReducedMotion.matches || frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (inView && !prefersReducedMotion.matches) {
            update(Math.min(window.innerHeight * .31, 300));
          }
        });
      };

      new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting;
        requestUpdate();
      }).observe(section);
      window.addEventListener('scroll', requestUpdate, { passive: true });
      window.addEventListener('resize', requestUpdate);
      bindMediaChange(prefersReducedMotion, requestUpdate);
      return requestUpdate;
    };

    const readingProgress = (readingLine, start, end) =>
      Math.max(0, Math.min(1, (readingLine - start) / (end - start))).toFixed(3);

    document.querySelectorAll('.process-flow').forEach(processFlow => {
      if (!('IntersectionObserver' in window)) return;
      const steps = [...processFlow.querySelectorAll('.process-flow-item')];
      const markers = [...processFlow.querySelectorAll('.process-step-marker')];
      let active = -1;

      observeReadingProgress(processFlow, readingLine => {
        const positions = markers.map(marker => {
          const bounds = marker.getBoundingClientRect();
          return bounds.top + bounds.height / 2;
        });
        let current = -1;
        positions.forEach((position, index) => {
          if (position <= readingLine) current = index;
          const nextPosition = positions[index + 1];
          if (nextPosition === undefined || nextPosition <= position) return;
          steps[index].style.setProperty('--process-progress', readingProgress(readingLine, position, nextPosition));
        });
        if (current !== active) {
          steps[active]?.classList.remove('is-current');
          steps[current]?.classList.add('is-current');
          active = current;
        }
      });
      bindMediaChange(prefersReducedMotion, () => {
        if (prefersReducedMotion.matches) {
          steps[active]?.classList.remove('is-current');
          active = -1;
          steps.forEach(step => step.style.removeProperty('--process-progress'));
        }
      });
    });

    const aboutValues = document.querySelector('.about-differentiators');
    if (aboutValues) {
      const items = [...aboutValues.querySelectorAll('.about-differentiator')];
      observeReadingProgress(aboutValues, readingLine => {
        const aboutReadingLine = readingLine + Math.min(window.innerHeight * .10, 90);
        const positions = items.map(item => item.getBoundingClientRect());
        items.forEach((item, index) => {
          const { top, bottom } = positions[index];
          item.style.setProperty('--about-line-progress', readingProgress(aboutReadingLine, top, bottom));
        });
      });
    }

    const faqList = document.querySelector('.shopify-faq-list');
    if (faqList) {
      const items = [...faqList.querySelectorAll('[data-reading-accent]')];
      const requestFaqUpdate = observeReadingProgress(faqList, readingLine => {
        const positions = items.map(item => item.getBoundingClientRect());
        items.forEach((item, index) => {
          const { top, bottom } = positions[index];
          item.style.setProperty('--faq-line-progress', readingProgress(readingLine, top, bottom));
        });
      });
      if (requestFaqUpdate) faqList.addEventListener('toggle', requestFaqUpdate, { capture: true });
    }

    const experienceTimeline = document.querySelector('.professional-roles');
    if (experienceTimeline) {
      const roles = [...experienceTimeline.querySelectorAll('.professional-role')];
      const markers = roles.map(role => role.querySelector('.professional-role-marker'));

      observeReadingProgress(experienceTimeline, readingLine => {
        const positions = markers.map(marker => {
          const bounds = marker.getBoundingClientRect();
          return bounds.top + bounds.height / 2;
        });

        roles.forEach((role, index) => {
          const position = positions[index];
          const nextPosition = positions[index + 1];
          const reached = position <= readingLine;
          role.classList.toggle('is-reached', reached);
          role.classList.toggle('is-current', reached && (nextPosition === undefined || readingLine < nextPosition));
          if (nextPosition > position) {
            role.style.setProperty('--experience-progress', readingProgress(readingLine, position, nextPosition));
          }
        });
        experienceTimeline.setAttribute('data-scroll-progress', '');
      });
    }

    /* ── Navbar ──────────────────────────────────────────────────────── */
    const nav = document.getElementById('nav');
    const ham = document.getElementById('hamburger');
    const mob = document.getElementById('nav-mobile');
    const navInner = nav?.querySelector('.nav-inner');
    const navLogo = nav?.querySelector('.nav-logo');
    const navLinksBar = nav?.querySelector('.nav-links');
    const navRight = nav?.querySelector('.nav-right');
    const navCta = nav?.querySelector('.nav-cta');
    const navControls = nav?.querySelector('.nav-controls');
    const mobileMenuClose = mob?.querySelector('[data-mobile-menu-close]');
    const mainContent = document.getElementById('main-content');
    const footer = document.querySelector('.footer');
    const skipLink = document.querySelector('.skip-link');
    const navDesktopLinks = Array.from(document.querySelectorAll('.nav-links a'));
    const navMobileLinks = Array.from(document.querySelectorAll('.nav-mobile-link'));
    const navAllLinks = [...navDesktopLinks, ...navMobileLinks];
    const navBackgroundTargets = [navLogo, navLinksBar, navCta, navControls, ham, mainContent, footer, skipLink].filter(Boolean);
    const languageMenus = Array.from(document.querySelectorAll('[data-language-menu]'));
    const servicesMenus = Array.from(document.querySelectorAll('[data-services-menu]'));
    let navFitFrame = 0;
    const navTopRevealThreshold = 56;
    const navHideStartThreshold = 112;
    const navDownTravelThreshold = 18;
    const navUpTravelThreshold = 10;
    const navJitterThreshold = 3;
    let navIsHidden = false;
    let navLastScrollY = Math.max(window.scrollY, 0);
    let navScrollDirection = 0;
    let navDirectionTravel = 0;
    let navVisibilityFrame = 0;
    let navVisibilityLockedUntil = 0;
    let navKeyboardMode = false;

    function navHasActiveInteraction() {
      const activeElement = document.activeElement;
      return ham.classList.contains('open')
        || languageMenus.some(menu => menu.classList.contains('is-open'))
        || servicesMenus.some(menu => menu.classList.contains('is-open'))
        || (navKeyboardMode && activeElement instanceof Element && (nav.contains(activeElement) || mob.contains(activeElement)));
    }

    function setNavHidden(isHidden) {
      if (navIsHidden === isHidden) return;
      navIsHidden = isHidden;
      nav.classList.toggle('is-hidden', isHidden);
    }

    function revealNavForInteraction(lockDuration = 0) {
      setNavHidden(false);
      navLastScrollY = Math.max(window.scrollY, 0);
      navScrollDirection = 0;
      navDirectionTravel = 0;
      if (lockDuration > 0) navVisibilityLockedUntil = performance.now() + lockDuration;
    }

    function updateNavVisibility() {
      const currentScrollY = Math.max(window.scrollY, 0);
      const delta = currentScrollY - navLastScrollY;
      navLastScrollY = currentScrollY;

      if (currentScrollY <= navTopRevealThreshold || navHasActiveInteraction() || performance.now() < navVisibilityLockedUntil) {
        setNavHidden(false);
        navScrollDirection = 0;
        navDirectionTravel = 0;
        navVisibilityFrame = 0;
        return;
      }

      if (Math.abs(delta) < navJitterThreshold) {
        navVisibilityFrame = 0;
        return;
      }

      const direction = delta > 0 ? 1 : -1;
      if (direction !== navScrollDirection) {
        navScrollDirection = direction;
        navDirectionTravel = Math.abs(delta);
      } else {
        navDirectionTravel += Math.abs(delta);
      }

      if (direction > 0 && currentScrollY > navHideStartThreshold && navDirectionTravel >= navDownTravelThreshold) {
        setNavHidden(true);
        navDirectionTravel = 0;
      } else if (direction < 0 && navDirectionTravel >= navUpTravelThreshold) {
        setNavHidden(false);
        navDirectionTravel = 0;
      }

      navVisibilityFrame = 0;
    }

    function requestNavVisibilityUpdate() {
      if (!navVisibilityFrame) navVisibilityFrame = requestAnimationFrame(updateNavVisibility);
    }

    function getLanguageMenuParts(menu) {
      return {
        trigger: menu.querySelector('.language-menu-trigger'),
        popover: menu.querySelector('.language-menu-popover'),
        options: Array.from(menu.querySelectorAll('.language-menu-option'))
      };
    }

    function closeLanguageMenu(menu, { restoreFocus = false } = {}) {
      const { trigger, popover } = getLanguageMenuParts(menu);
      if (!trigger || !popover) return;
      menu.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      popover.hidden = true;
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    function closeLanguageMenus(except = null) {
      languageMenus.forEach(menu => {
        if (menu !== except) closeLanguageMenu(menu);
      });
    }

    function openLanguageMenu(menu, focusTarget = 'current') {
      const { trigger, popover, options } = getLanguageMenuParts(menu);
      if (!trigger || !popover || !options.length) return;
      revealNavForInteraction();
      closeLanguageMenus(menu);
      menu.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      popover.hidden = false;
      const target = focusTarget === 'last'
        ? options.at(-1)
        : (options.find(option => option.hasAttribute('aria-current')) || options[0]);
      window.requestAnimationFrame(() => target?.focus({ preventScroll: true }));
    }

    languageMenus.forEach(menu => {
      const { trigger, popover, options } = getLanguageMenuParts(menu);
      if (!trigger || !popover || !options.length) return;

      const toggleLanguageMenu = () => {
        if (trigger.getAttribute('aria-expanded') === 'true') {
          closeLanguageMenu(menu, { restoreFocus: true });
        } else {
          openLanguageMenu(menu);
        }
      };

      trigger.addEventListener('click', toggleLanguageMenu);

      trigger.addEventListener('keydown', event => {
        if (['Enter', ' ', 'Spacebar'].includes(event.key)) {
          event.preventDefault();
          toggleLanguageMenu();
          return;
        }
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          openLanguageMenu(menu, event.key === 'ArrowUp' ? 'last' : 'current');
        }
      });

      popover.addEventListener('keydown', event => {
        const currentIndex = options.indexOf(document.activeElement);
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeLanguageMenu(menu, { restoreFocus: true });
          return;
        }
        if (event.key === 'Tab') {
          closeLanguageMenu(menu);
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        let nextIndex = currentIndex;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = options.length - 1;
        if (event.key === 'ArrowDown') nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % options.length;
        if (event.key === 'ArrowUp') nextIndex = currentIndex < 0 ? options.length - 1 : (currentIndex - 1 + options.length) % options.length;
        options[nextIndex]?.focus({ preventScroll: true });
      });
    });

    function closeServicesMenus(except = null) {
      servicesMenus.forEach(menu => {
        if (menu === except) return;
        menu.classList.remove('is-open');
        menu.querySelector('.nav-services-trigger')?.setAttribute('aria-expanded', 'false');
        const popover = menu.querySelector('.nav-services-popover');
        if (popover) popover.hidden = true;
      });
    }

    servicesMenus.forEach(menu => {
      const trigger = menu.querySelector('.nav-services-trigger');
      const popover = menu.querySelector('.nav-services-popover');
      if (!trigger || !popover) return;
      const setOpen = open => {
        closeServicesMenus(menu);
        menu.classList.toggle('is-open', open);
        trigger.setAttribute('aria-expanded', String(open));
        popover.hidden = !open;
        if (open) revealNavForInteraction();
      };
      trigger.addEventListener('click', () => setOpen(menu.classList.contains('nav-services--mobile') ? !menu.classList.contains('is-open') : true));
      trigger.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); popover.querySelector('a')?.focus(); }
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); }
      });
      menu.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.focus(); }
        if (event.key === 'Tab') window.setTimeout(() => { if (!menu.contains(document.activeElement)) setOpen(false); }, 0);
      });
      if (!menu.classList.contains('nav-services--mobile')) {
        menu.addEventListener('pointerenter', () => setOpen(true));
        menu.addEventListener('pointerleave', () => { if (!menu.contains(document.activeElement)) setOpen(false); });
      }
    });

    document.addEventListener('click', event => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-language-menu]')) closeLanguageMenus();
      if (!(event.target instanceof Element) || !event.target.closest('[data-services-menu]')) closeServicesMenus();
    });

    document.addEventListener('keydown', () => {
      navKeyboardMode = true;
    }, true);

    document.addEventListener('pointerdown', () => {
      navKeyboardMode = false;
    }, { capture: true, passive: true });

    function syncNavSurface() {
      nav.classList.toggle('scrolled', window.scrollY > 24 || ham.classList.contains('open'));
    }

    function desktopNavNeedsMoreSpace() {
      if (!navInner || !navLogo || !navLinksBar || !navRight) return false;

      const { paddingLeft, paddingRight, columnGap } = getComputedStyle(navInner);
      const reservedSpace = navLogo.offsetWidth + navRight.offsetWidth
        + parseFloat(paddingLeft) + parseFloat(paddingRight) + 2 * parseFloat(columnGap);
      const availableLinkWidth = navInner.clientWidth - reservedSpace;

      return navLinksBar.offsetWidth > availableLinkWidth;
    }

    function requestDesktopNavFit() {
      if (navFitFrame) return;

      navFitFrame = requestAnimationFrame(() => {
        if (!navInner) {
          navFitFrame = 0;
          return;
        }

        navInner.classList.remove('nav-fit-compact', 'nav-fit-tight', 'nav-fit-hide-cta');

        if (window.innerWidth <= 1180 || !navLinksBar || !navCta) {
          navFitFrame = 0;
          return;
        }

        navFitFrame = requestAnimationFrame(() => {
          if (!desktopNavNeedsMoreSpace()) {
            navFitFrame = 0;
            return;
          }

          navInner.classList.add('nav-fit-compact');
          navFitFrame = requestAnimationFrame(() => {
            if (desktopNavNeedsMoreSpace()) {
              navInner.classList.add('nav-fit-tight');
              if (desktopNavNeedsMoreSpace()) navInner.classList.add('nav-fit-hide-cta');
            }
            navFitFrame = 0;
          });
        });
      });
    }

    function getMobileMenuFocusables() {
      return Array.from(mob.querySelectorAll('a[href], button:not([disabled])'))
        .filter(element => !element.hasAttribute('inert') && !element.closest('[hidden]') && element.getClientRects().length);
    }

    function syncMobileMenuLabel() {
      const isOpen = ham.classList.contains('open');
      const label = isOpen ? ham.dataset.labelClose : ham.dataset.labelOpen;
      ham.setAttribute('aria-label', label || (isOpen ? 'Close menu' : 'Open menu'));
    }

    function setBackgroundInert(isInert) {
      navBackgroundTargets.forEach(element => {
        element.toggleAttribute('inert', isInert);
      });
    }

    function setNavOpen(isOpen, { restoreFocus = !isOpen } = {}) {
      closeLanguageMenus();
      closeServicesMenus();
      if (isOpen) revealNavForInteraction();
      ham.classList.toggle('open', isOpen);
      ham.setAttribute('aria-expanded', String(isOpen));
      nav.classList.toggle('menu-open', isOpen);
      mob.classList.toggle('open', isOpen);
      mob.setAttribute('aria-hidden', String(!isOpen));
      mob.toggleAttribute('inert', !isOpen);
      setBackgroundInert(isOpen);
      document.body.style.overflow = isOpen ? 'hidden' : '';
      syncMobileMenuLabel();
      syncNavSurface();

      if (isOpen) {
        window.setTimeout(() => {
          if (ham.classList.contains('open')) {
            getMobileMenuFocusables()[0]?.focus({ preventScroll: true });
          }
        }, 50);
      } else if (restoreFocus) {
        window.setTimeout(() => {
          if (!ham.classList.contains('open')) {
            ham.focus({ preventScroll: true });
          }
        }, 50);
      }
    }

    window.addEventListener('scroll', () => {
      syncNavSurface();
      requestNavVisibilityUpdate();
    }, { passive: true });
    window.addEventListener('resize', () => {
      requestDesktopNavFit();
      revealNavForInteraction();

      if (window.innerWidth > 1180 && ham.classList.contains('open')) {
        setNavOpen(false, { restoreFocus: false });
      }
    });

    ham.addEventListener('click', () => {
      setNavOpen(!ham.classList.contains('open'));
    });

    mobileMenuClose?.addEventListener('click', () => {
      setNavOpen(false);
    });

    mob.addEventListener('click', e => {
      if (e.target === mob) {
        setNavOpen(false);
      }
    });

    mob.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        setNavOpen(false);
      });
    });

    document.addEventListener('focusin', event => {
      if (event.target instanceof Element && (nav.contains(event.target) || mob.contains(event.target))) {
        revealNavForInteraction();
      }
    });

    document.querySelectorAll('.nav a[href^="#"], .nav-mobile a[href^="#"]').forEach(link => {
      link.addEventListener('click', () => {
        revealNavForInteraction(700);
        requestActiveNavLinkUpdate();
      });
    });

    window.addEventListener('keydown', e => {
      if (!ham.classList.contains('open')) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        setNavOpen(false);
        return;
      }

      if (e.key !== 'Tab') return;

      const focusables = getMobileMenuFocusables();
      if (!focusables.length) {
        e.preventDefault();
        ham.focus({ preventScroll: true });
        return;
      }

      const firstFocusable = focusables[0];
      const lastFocusable = focusables[focusables.length - 1];
      const activeElement = document.activeElement;

      if (!mob.contains(activeElement)) {
        e.preventDefault();
        firstFocusable.focus();
      } else if (e.shiftKey && activeElement === firstFocusable) {
        e.preventDefault();
        lastFocusable.focus();
      } else if (!e.shiftKey && activeElement === lastFocusable) {
        e.preventDefault();
        firstFocusable.focus();
      }
    });

    setNavOpen(false, { restoreFocus: false });
    syncNavSurface();
    requestNavVisibilityUpdate();
    requestDesktopNavFit();

    if (navInner) {
      let observedNavWidth = 0;
      const navResizeObserver = new ResizeObserver(entries => {
        const nextWidth = entries[0]?.contentRect.width || 0;
        if (Math.abs(nextWidth - observedNavWidth) < 0.5) return;
        observedNavWidth = nextWidth;
        requestDesktopNavFit();
      });
      navResizeObserver.observe(navInner);
    }

    if (document.fonts?.ready) {
      document.fonts.ready.then(requestDesktopNavFit);
    }

    /* ── Scroll Reveal ───────────────────────────────────────────────── */
    const observeReveals = (selector, rootMargin) => {
      const targets = document.querySelectorAll(selector);
      if (!targets.length) return;
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        });
      }, { threshold: 0.01, rootMargin });
      targets.forEach(element => observer.observe(element));
    };
    if ('IntersectionObserver' in window) {
      observeReveals('.reveal, .divider, body:not(.shopify-page) .shopify-enter', '0px 0px 12% 0px');
      observeReveals('[data-credentials-enter]', '0px 0px -5% 0px');
      observeReveals('.shopify-page :is(.shopify-enter, [data-service-title])', '0px');
    }

    /* ── Premium Section State ──────────────────────────────────────── */
    const premiumSections = document.querySelectorAll('[data-premium-section]');
    const premiumDividers = Array.from(document.querySelectorAll('.divider'));

    if (isPerformanceMode()) {
      premiumSections.forEach(section => section.classList.add('in-view'));
    } else {
      const premiumSectionObs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          entry.target.classList.toggle('in-view', entry.isIntersecting);
        });
      }, { threshold: 0.02, rootMargin: '0px 0px 10% 0px' });

      premiumSections.forEach(section => premiumSectionObs.observe(section));
    }

    if (premiumSections.length) {
      const sectionEntranceObs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;

          entry.target.classList.add('section-animated');
          sectionEntranceObs.unobserve(entry.target);
        });
      }, { threshold: 0.16, rootMargin: '0px 0px -8% 0px' });

      premiumSections.forEach(section => sectionEntranceObs.observe(section));
    }

    /* ── Divider Parallax ───────────────────────────────────────────── */
    if (premiumDividers.length) {
      const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
      let dividerMotionFrame = 0;

      const resetDividerMotion = () => {
        premiumDividers.forEach(divider => {
          divider.style.setProperty('--divider-strength', '0');
          divider.style.setProperty('--divider-travel', '.5');
          divider.style.setProperty('--divider-shell-shift', '0px');
          divider.style.setProperty('--divider-line-shift', '0px');
          divider.style.setProperty('--divider-line-drift', '0px');
        });
      };

      const updateDividerMotion = () => {
        if (isPerformanceMode()) {
          resetDividerMotion();
          dividerMotionFrame = 0;
          return;
        }

        const viewportHeight = window.innerHeight || 1;

        const dividerStates = premiumDividers.map(divider => {
          const rect = divider.getBoundingClientRect();
          const dividerMid = rect.top + (rect.height * 0.5);
          const normalized = clamp((dividerMid - (viewportHeight * 0.5)) / viewportHeight, -1, 1);
          const travel = clamp(0.5 - (normalized * 0.72), 0, 1);

          return {
            divider,
            strength: 1 - clamp(Math.abs(normalized) * 1.9, 0, 1),
            travel,
            shellShift: -normalized * 24,
            lineShift: -normalized * 10,
            lineDrift: (travel - 0.5) * 22
          };
        });

        dividerStates.forEach(({ divider, strength, travel, shellShift, lineShift, lineDrift }) => {
          divider.style.setProperty('--divider-strength', strength.toFixed(3));
          divider.style.setProperty('--divider-travel', travel.toFixed(3));
          divider.style.setProperty('--divider-shell-shift', `${shellShift.toFixed(2)}px`);
          divider.style.setProperty('--divider-line-shift', `${lineShift.toFixed(2)}px`);
          divider.style.setProperty('--divider-line-drift', `${lineDrift.toFixed(2)}px`);
        });

        dividerMotionFrame = 0;
      };

      const requestDividerMotionFrame = () => {
        if (!dividerMotionFrame) {
          dividerMotionFrame = requestAnimationFrame(updateDividerMotion);
        }
      };

      window.addEventListener('scroll', requestDividerMotionFrame, { passive: true });
      window.addEventListener('resize', requestDividerMotionFrame);
      bindMediaChange(prefersReducedMotion, requestDividerMotionFrame);
      bindMediaChange(compactMotionQuery, requestDividerMotionFrame);
      requestDividerMotionFrame();
    }

    /* ── Scroll Line Reveal ─────────────────────────────────────────── */
    let scrollRevealLines = [];

    const collectScrollRevealLines = () => {
      scrollRevealLines = Array.from(document.querySelectorAll('.scroll-reveal-line'));
    };

    const setScrollRevealProgress = (line, progress) => {
      line.style.setProperty('--line-progress', progress.toFixed(3));
    };

    const updateScrollRevealLines = () => {
      const viewportHeight = window.innerHeight || 1;
      const start = viewportHeight * 0.94;
      const end = viewportHeight * 0.5;
      const distance = Math.max(start - end, 1);

      const lineStates = scrollRevealLines.map(line => {
        const rect = line.getBoundingClientRect();
        const anchor = rect.top + (rect.height * 0.5);
        return { line, progress: Math.max(0, Math.min(1, (start - anchor) / distance)) };
      });

      lineStates.forEach(({ line, progress }) => setScrollRevealProgress(line, progress));
    };

    let scrollRevealFrame = 0;
    const requestScrollRevealUpdate = () => {
      if (isPerformanceMode()) {
        scrollRevealLines.forEach(line => setScrollRevealProgress(line, 1));
        return;
      }

      if (!scrollRevealFrame) {
        scrollRevealFrame = requestAnimationFrame(() => {
          updateScrollRevealLines();
          scrollRevealFrame = 0;
        });
      }
    };

    const syncScrollRevealMotion = () => {
      collectScrollRevealLines();

      if (isPerformanceMode()) {
        scrollRevealLines.forEach(line => setScrollRevealProgress(line, 1));
        return;
      }

      requestScrollRevealUpdate();
    };

    window.refreshScrollLineReveal = syncScrollRevealMotion;
    window.addEventListener('scroll', requestScrollRevealUpdate, { passive: true });
    window.addEventListener('resize', requestScrollRevealUpdate);

    bindMediaChange(prefersReducedMotion, syncScrollRevealMotion);
    bindMediaChange(compactMotionQuery, syncScrollRevealMotion);

    /* ── Client feedback slider ─────────────────────────────────────── */
    document.querySelectorAll('[data-testimonial-slider]').forEach(slider => {
      const slides = [...slider.querySelectorAll('[data-testimonial-slide]')];
      if (slides.length < 2) return;

      const controls = slider.querySelector('[data-testimonial-controls]');
      const selectors = [...controls.querySelectorAll('[data-testimonial-select]')];
      const counter = controls.querySelector('[data-testimonial-counter]');
      const status = slider.querySelector('[data-testimonial-status]');
      const track = slider.querySelector('.client-feedback-track');
      let currentIndex = 0;
      let touchStart;

      function showTestimonial(index, direction, moveFocus = false) {
        const nextIndex = (index + slides.length) % slides.length;
        if (nextIndex === currentIndex) return;

        const outgoing = slides[currentIndex];
        const incoming = slides[nextIndex];
        const shouldMoveFocus = moveFocus || outgoing.contains(document.activeElement);
        selectors[currentIndex].setAttribute('aria-pressed', 'false');
        currentIndex = nextIndex;
        selectors[currentIndex].setAttribute('aria-pressed', 'true');
        if (shouldMoveFocus) selectors[currentIndex].focus({ preventScroll: true });

        outgoing.hidden = true;
        outgoing.removeAttribute('data-direction');
        incoming.dataset.direction = direction < 0 ? 'previous' : 'next';
        incoming.hidden = false;

        const current = String(currentIndex + 1);
        const total = String(slides.length);
        counter.textContent = `${current.padStart(2, '0')} / ${total.padStart(2, '0')}`;
        status.textContent = `${slider.dataset.statusTemplate.replace('{current}', current).replace('{total}', total)} · ${selectors[currentIndex].firstElementChild.textContent}`;
      }

      slides.slice(1).forEach(slide => { slide.hidden = true; });
      controls.hidden = false;
      selectors.forEach((button, index) => {
        button.addEventListener('click', () => showTestimonial(index, index - currentIndex));
      });
      controls.querySelector('[data-testimonial-previous]').addEventListener('click', () => showTestimonial(currentIndex - 1, -1));
      controls.querySelector('[data-testimonial-next]').addEventListener('click', () => showTestimonial(currentIndex + 1, 1));
      controls.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const direction = event.key === 'ArrowLeft' ? -1 : 1;
        showTestimonial(currentIndex + direction, direction, selectors.includes(event.target));
      });

      track.addEventListener('touchstart', event => {
        touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
      }, { passive: true });
      track.addEventListener('touchcancel', () => { touchStart = undefined; });
      track.addEventListener('touchend', event => {
        const start = touchStart;
        touchStart = undefined;
        if (!start || event.touches.length || event.changedTouches.length !== 1) return;
        const touch = event.changedTouches[0];
        const x = touch.clientX - start.clientX;
        const y = touch.clientY - start.clientY;
        if (Math.abs(x) < 48 || Math.abs(x) <= Math.abs(y) * 1.5) return;
        const direction = x < 0 ? 1 : -1;
        showTestimonial(currentIndex + direction, direction);
      }, { passive: true });
    });

    /* ── Project inquiry form ───────────────────────────────────────── */
    document.querySelectorAll('[data-contact-form]').forEach(form => {
      const fields = Array.from(form.querySelectorAll('[data-contact-field]'));
      const submit = form.querySelector('[data-contact-submit]');
      const submitLabel = submit?.querySelector('span');
      const status = form.querySelector('[data-contact-status]');
      const endpoint = form.dataset.contactEndpoint?.trim() || '';
      const pageLanguage = document.documentElement.lang.toLowerCase();
      const locale = pageLanguage.startsWith('sr') ? 'sr' : pageLanguage.startsWith('de') ? 'de' : 'en';
      let submitting = false;

      submit?.removeAttribute('disabled');

      const clearFieldError = field => {
        const error = field.closest('.contact-field')?.querySelector('[data-contact-error]');
        field.removeAttribute('aria-invalid');
        if (error) error.textContent = '';
      };

      const validateField = field => {
        clearFieldError(field);
        let message = '';
        if (field.validity.valueMissing) {
          message = status?.dataset.errorRequired || '';
        } else if (field.validity.typeMismatch) {
          message = status?.dataset.errorEmail || '';
        } else if (field.validity.tooShort) {
          message = status?.dataset.errorDetails || '';
        }

        if (message) {
          field.setAttribute('aria-invalid', 'true');
          const error = field.closest('.contact-field')?.querySelector('[data-contact-error]');
          if (error) error.textContent = message;
          return false;
        }
        return true;
      };

      const setStatus = (message, state = '') => {
        if (!status) return;
        status.textContent = message;
        if (state) status.dataset.state = state;
        else delete status.dataset.state;
      };

      fields.forEach(field => {
        field.addEventListener('blur', () => validateField(field));
        field.addEventListener('input', () => {
          if (field.getAttribute('aria-invalid') === 'true') validateField(field);
          if (status?.dataset.state) setStatus('');
        });
        field.addEventListener('change', () => {
          if (field.getAttribute('aria-invalid') === 'true') validateField(field);
          if (status?.dataset.state) setStatus('');
        });
      });

      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submitting) return;
        const results = fields.map(validateField);
        const firstInvalid = fields[results.findIndex(result => !result)];
        if (firstInvalid) {
          firstInvalid.focus();
          return;
        }

        if (!endpoint || form.dataset.contactEndpointStatus !== 'configured') {
          setStatus(status?.dataset.messageUnavailable || '', 'error');
          return;
        }

        submitting = true;
        submit?.setAttribute('disabled', '');
        submit?.setAttribute('aria-disabled', 'true');
        if (submitLabel) submitLabel.textContent = submit.dataset.labelSending || '';
        setStatus('', 'pending');

        try {
          const payload = Object.fromEntries(new FormData(form));
          payload.locale = locale;
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload)
          });
          const result = await response.json().catch(() => null);
          if (!response.ok || result?.ok !== true) throw new Error('Contact request was not accepted');
          form.reset();
          fields.forEach(clearFieldError);
          setStatus(status?.dataset.messageSuccess || '', 'success');
        } catch {
          setStatus(status?.dataset.messageError || '', 'error');
        } finally {
          submitting = false;
          submit?.removeAttribute('disabled');
          submit?.removeAttribute('aria-disabled');
          if (submitLabel) submitLabel.textContent = submit.dataset.labelDefault || '';
        }
      });
    });

    /* ── Active nav link ─────────────────────────────────────────────── */
    const navSectionIds = [...new Set(navAllLinks
      .map(link => link.getAttribute('href'))
      .filter(href => href?.startsWith('#'))
      .map(href => href.slice(1)))];
    const sections = navSectionIds.map(id => document.getElementById(id)).filter(Boolean);

    const overviewSections = [...(mainContent?.querySelectorAll(':scope > [id][data-section-label]') ?? [])];
    const overviewLinks = overviewSections.map(section => {
      const link = document.createElement('a');
      link.href = `#${section.id}`;
      link.textContent = section.dataset.sectionLabel;
      return link;
    });
    let currentOverviewIndex = -1;

    if (overviewLinks.length) {
      const overview = document.createElement('nav');
      overview.className = 'section-overview';
      overview.setAttribute('aria-label', mainContent.dataset.sectionOverview);
      const list = document.createElement('ol');
      list.setAttribute('role', 'list');
      overviewLinks.forEach(link => {
        const item = document.createElement('li');
        item.append(link);
        list.append(item);
      });
      overview.append(list);
      mainContent.before(overview);
    }

    function updateSectionOverview(atPageEnd) {
      if (!overviewLinks.length) return;

      const readingLine = Math.min(window.innerHeight * 0.32, 220);
      const reachedIndex = overviewSections.findLastIndex(section => section.getBoundingClientRect().top <= readingLine);
      const nextIndex = atPageEnd ? overviewLinks.length - 1 : Math.max(0, reachedIndex);
      if (nextIndex === currentOverviewIndex) return;

      overviewLinks[currentOverviewIndex]?.removeAttribute('aria-current');
      overviewLinks[nextIndex].setAttribute('aria-current', 'location');
      overviewLinks.forEach((link, index) => link.classList.toggle('is-passed', index < nextIndex));
      currentOverviewIndex = nextIndex;
    }

    function setActiveNavLink(id) {
      navAllLinks.forEach(link => {
        const href = link.getAttribute('href');
        if (!href?.startsWith('#')) return;
        const isActive = id && href === `#${id}`;
        link.classList.toggle('is-active', Boolean(isActive));

        if (isActive) {
          link.setAttribute('aria-current', 'location');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    }

    let navSectionFrame = 0;

    function updateActiveNavLink() {
      const anchorLine = window.scrollY + nav.offsetHeight + 80;
      let activeSectionId = '';

      sections.forEach(section => {
        if (anchorLine >= section.offsetTop) {
          activeSectionId = section.id;
        }
      });

      const maximumScrollY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
      if (window.scrollY >= maximumScrollY - 2 && sections.length) {
        activeSectionId = sections.at(-1).id;
      }

      updateSectionOverview(maximumScrollY > 2 && window.scrollY >= maximumScrollY - 2);
      setActiveNavLink(activeSectionId);
      navSectionFrame = 0;
    }

    function requestActiveNavLinkUpdate() {
      if (!navSectionFrame) {
        navSectionFrame = requestAnimationFrame(updateActiveNavLink);
      }
    }

    window.addEventListener('scroll', requestActiveNavLinkUpdate, { passive: true });
    window.addEventListener('resize', requestActiveNavLinkUpdate);
    if (overviewLinks.length) {
      window.addEventListener('pageshow', requestActiveNavLinkUpdate);
      if ('ResizeObserver' in window) new ResizeObserver(requestActiveNavLinkUpdate).observe(mainContent);
    }
    requestActiveNavLinkUpdate();

    /* ── Progressive line reveal enhancement ────────────────────────── */
    function normalizeLineText(value) {
      return typeof value === 'string'
        ? value.replace(/\s+/g, ' ').trim()
        : '';
    }

    function createStaticLineMeasurement(element, text) {
      const width = Math.round(element.getBoundingClientRect().width);
      const computedStyle = window.getComputedStyle(element);
      const measure = document.createElement('div');

      measure.setAttribute('aria-hidden', 'true');
      measure.style.position = 'absolute';
      measure.style.left = '-9999px';
      measure.style.top = '0';
      measure.style.visibility = 'hidden';
      measure.style.pointerEvents = 'none';
      measure.style.width = `${Math.max(width + 14, width)}px`;
      measure.style.padding = '0';
      measure.style.margin = '0';
      measure.style.border = '0';
      measure.style.whiteSpace = 'normal';
      measure.style.wordBreak = computedStyle.wordBreak;
      measure.style.overflowWrap = computedStyle.overflowWrap;
      measure.style.letterSpacing = computedStyle.letterSpacing;
      measure.style.wordSpacing = computedStyle.wordSpacing;
      measure.style.lineHeight = computedStyle.lineHeight;
      measure.style.font = computedStyle.font;
      measure.style.fontKerning = computedStyle.fontKerning;
      measure.style.fontFeatureSettings = computedStyle.fontFeatureSettings;
      measure.style.fontVariationSettings = computedStyle.fontVariationSettings;
      measure.style.textTransform = computedStyle.textTransform;
      measure.style.textIndent = computedStyle.textIndent;

      const computedTextWrap = computedStyle.getPropertyValue('text-wrap');
      if (computedTextWrap) {
        measure.style.setProperty('text-wrap', computedTextWrap);
      }

      text.split(/\s+/).filter(Boolean).forEach((word, index, words) => {
        const token = document.createElement('span');
        token.textContent = index === words.length - 1 ? word : `${word} `;
        measure.appendChild(token);
      });

      return { element, measure, text, width };
    }

    function readStaticLines({ measure, text, width }) {
      if (!text || width <= 0) return text ? [text] : [];

      const lines = [];
      let currentTop = null;
      let currentLine = '';

      Array.from(measure.children).forEach(token => {
        const tokenTop = Math.round(token.offsetTop);

        if (currentTop === null) {
          currentTop = tokenTop;
        }

        if (tokenTop !== currentTop) {
          const trimmedLine = currentLine.trim();

          if (trimmedLine) {
            lines.push(trimmedLine);
          }

          currentLine = '';
          currentTop = tokenTop;
        }

        currentLine += token.textContent || '';
      });

      const trimmedLine = currentLine.trim();

      if (trimmedLine) {
        lines.push(trimmedLine);
      }

      return lines.length ? lines : [text];
    }

    function renderStaticLines(element, lines) {
      element.replaceChildren();
      element.classList.add('is-line-enhanced');

      lines.forEach(textLine => {
        const line = document.createElement('span');
        line.className = 'scroll-reveal-line';

        const base = document.createElement('span');
        base.className = 'scroll-reveal-line-base';
        base.innerHTML = textLine;

        const ink = document.createElement('span');
        ink.className = 'scroll-reveal-line-ink';
        ink.innerHTML = textLine;
        ink.setAttribute('aria-hidden', 'true');

        line.append(base, ink);
        element.appendChild(line);
      });
    }

    let staticLineReadFrame = 0;
    let staticLineWriteFrame = 0;
    let staticLineRerenderPending = false;

    const prepareStaticLineBlocks = () => {
      staticLineReadFrame = 0;
      const measurements = Array.from(document.querySelectorAll('[data-line-reveal-source]'), element => (
        createStaticLineMeasurement(element, normalizeLineText(element._lineRevealSourceHtml || ''))
      ));
      const fragment = document.createDocumentFragment();
      measurements.forEach(({ measure }) => fragment.appendChild(measure));
      document.body.appendChild(fragment);

      staticLineWriteFrame = requestAnimationFrame(() => {
        const renderedLines = measurements.map(measurement => ({
          element: measurement.element,
          lines: readStaticLines(measurement)
        }));

        measurements.forEach(({ measure }) => measure.remove());
        renderedLines.forEach(({ element, lines }) => renderStaticLines(element, lines));
        syncScrollRevealMotion();
        staticLineWriteFrame = 0;
        if (staticLineRerenderPending) {
          staticLineRerenderPending = false;
          requestStaticLineRerender();
        }
      });
    };

    const requestStaticLineRerender = () => {
      if (staticLineReadFrame || staticLineWriteFrame) {
        staticLineRerenderPending = true;
        return;
      }
      staticLineReadFrame = requestAnimationFrame(prepareStaticLineBlocks);
    };

    document.querySelectorAll('[data-line-reveal-source]').forEach(element => {
      element._lineRevealSourceHtml = element.innerHTML;
    });
    requestStaticLineRerender();

    window.addEventListener('resize', requestStaticLineRerender);

    if (document.fonts?.ready) {
      document.fonts.ready.then(requestStaticLineRerender);
    }

  }());
