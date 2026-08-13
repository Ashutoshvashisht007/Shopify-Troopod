/* ==========================================================================
   Purelane — section behaviour

   Rewritten from the prototype's single IIFE. Three things were wrong with it
   for a theme context:

   1. It addressed unique element ids (#hstage, #hdots, #heroProd). Two hero
      sections on one page would fight over the same nodes, and a section added
      in the theme editor after first paint was never wired up at all.
   2. Its reveal observer ran once over document.querySelectorAll('.rv') on
      load, so anything the editor injected later stayed invisible at opacity:0.
   3. Its scene picker walked offsetParent chains for every zone on every
      scroll frame — a forced layout per frame, on the main thread.

   Here the carousel is a custom element, so connectedCallback /
   disconnectedCallback give us editor lifecycle for free, and scene tracking
   is IntersectionObserver-driven with no scroll handler at all.
   ========================================================================== */

(function () {
  'use strict';

  // The script is loaded once from the layout. This guard means that if it is
  // ever pulled in a second time — a merchant pasting it into a custom section,
  // an app injecting it — it still only wires everything up once.
  if (window.__purelaneBooted) return;
  window.__purelaneBooted = true;

  var motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var prefersReducedMotion = function () { return motionQuery.matches; };

  /* ----------------------------------------------------------------------
     Reveal on scroll
     One observer for the page. Re-scanned when the editor loads a section, so
     newly inserted blocks animate in like every other one.
     ---------------------------------------------------------------------- */

  var revealObserver = null;

  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
  }

  function bindReveals(root) {
    var targets = (root || document).querySelectorAll('.purelane .rv:not(.in)');

    // No IntersectionObserver, or the visitor asked for less motion: show the
    // content immediately rather than leaving it at opacity:0.
    if (!revealObserver || prefersReducedMotion()) {
      targets.forEach(function (el) { el.classList.add('in'); });
      return;
    }

    targets.forEach(function (el) { revealObserver.observe(el); });
  }

  /* ----------------------------------------------------------------------
     Scene backdrop
     Sections declare the depth they belong to with data-scene. Each one is
     watched against a zero-height band across the middle of the viewport;
     whichever section is crossing that line owns the backdrop. Order comes
     from the DOM, so reordering sections reorders the scenes.
     ---------------------------------------------------------------------- */

  var scenes = {
    root: null,
    layers: [],
    zones: new Set(),
    observer: null,
    current: 0,

    init: function () {
      this.root = document.getElementById('purelane-scenes');
      if (!this.root || !('IntersectionObserver' in window)) return;

      this.layers = Array.prototype.slice.call(this.root.querySelectorAll('.scene'));

      var self = this;
      this.observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) self.zones.add(entry.target);
          else self.zones.delete(entry.target);
        });
        self.apply();
      }, { rootMargin: '-50% 0px -50% 0px', threshold: 0 });

      this.observe(document);
    },

    observe: function (root) {
      if (!this.observer) return;
      var self = this;
      (root || document).querySelectorAll('[data-scene]').forEach(function (zone) {
        self.observer.observe(zone);
      });
    },

    // A section being removed never fires an "unobserve" intersection, so drop
    // it from the active set explicitly before the editor tears it down.
    forget: function (root) {
      if (!this.observer) return;
      var self = this;
      (root || document).querySelectorAll('[data-scene]').forEach(function (zone) {
        self.observer.unobserve(zone);
        self.zones.delete(zone);
      });
      this.apply();
    },

    apply: function () {
      if (!this.zones.size) return; // between sections: hold the last scene

      // Deepest zone in DOM order wins, so nested/overlapping sections resolve
      // to the one furthest down the page.
      var depth = 0;
      this.zones.forEach(function (zone) {
        var value = parseInt(zone.getAttribute('data-scene'), 10);
        if (value > 0) depth = value;
      });

      if (!depth || depth === this.current) return;
      this.current = depth;

      this.layers.forEach(function (layer, index) {
        layer.classList.toggle('on', index + 1 === depth);
      });
      this.root.setAttribute('data-d', String(depth));
    }
  };

  /* ----------------------------------------------------------------------
     <purelane-carousel>
     Drives the hero product stage and any other slide/dot pairing. Everything
     is queried inside the element, so instances never collide.
     ---------------------------------------------------------------------- */

  var PurelaneCarousel = (function () {
    function PurelaneCarousel() {
      return Reflect.construct(HTMLElement, [], PurelaneCarousel);
    }

    PurelaneCarousel.prototype = Object.create(HTMLElement.prototype);
    PurelaneCarousel.prototype.constructor = PurelaneCarousel;
    Object.setPrototypeOf(PurelaneCarousel, HTMLElement);

    PurelaneCarousel.prototype.connectedCallback = function () {
      this.slides = Array.prototype.slice.call(this.querySelectorAll('[data-slide]'));
      this.dots = Array.prototype.slice.call(this.querySelectorAll('[data-dot]'));
      this.status = this.querySelector('[data-carousel-status]');
      // Optional visible caption (the proof rotator uses it).
      this.captionTitle = this.querySelector('[data-caption-title]');
      this.captionNote = this.querySelector('[data-caption-note]');
      this.index = 0;
      this.timer = null;
      this.visible = true;

      if (this.slides.length < 2) return;

      this.interval = parseInt(this.getAttribute('data-interval'), 10) || 4200;

      this.onDotClick = this.onDotClick.bind(this);
      this.onKeydown = this.onKeydown.bind(this);
      this.pause = this.pause.bind(this);
      this.resume = this.resume.bind(this);
      this.onVisibilityChange = this.onVisibilityChange.bind(this);
      this.onMotionChange = this.onMotionChange.bind(this);

      this.dots.forEach(function (dot, i) {
        dot.addEventListener('click', this.onDotClick);
        dot.setAttribute('data-index', String(i));
      }, this);

      this.addEventListener('keydown', this.onKeydown);
      this.addEventListener('mouseenter', this.pause);
      this.addEventListener('mouseleave', this.resume);
      this.addEventListener('focusin', this.pause);
      this.addEventListener('focusout', this.resume);
      document.addEventListener('visibilitychange', this.onVisibilityChange);

      if (motionQuery.addEventListener) {
        motionQuery.addEventListener('change', this.onMotionChange);
      }

      // Don't burn frames animating a carousel that is scrolled out of view.
      if ('IntersectionObserver' in window) {
        var self = this;
        this.viewObserver = new IntersectionObserver(function (entries) {
          self.visible = entries[0].isIntersecting;
          if (self.visible) self.resume();
          else self.stop();
        }, { threshold: 0 });
        this.viewObserver.observe(this);
      }

      this.show(0);
      this.resume();
    };

    PurelaneCarousel.prototype.disconnectedCallback = function () {
      this.stop();
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      if (motionQuery.removeEventListener) {
        motionQuery.removeEventListener('change', this.onMotionChange);
      }
      if (this.viewObserver) this.viewObserver.disconnect();
    };

    PurelaneCarousel.prototype.show = function (index) {
      this.index = (index + this.slides.length) % this.slides.length;

      this.slides.forEach(function (slide, i) {
        var on = i === this.index;
        slide.classList.toggle('on', on);
        slide.setAttribute('aria-hidden', on ? 'false' : 'true');
      }, this);

      this.dots.forEach(function (dot, i) {
        var on = i === this.index;
        dot.classList.toggle('on', on);
        dot.setAttribute('aria-selected', on ? 'true' : 'false');
        dot.setAttribute('tabindex', on ? '0' : '-1');
      }, this);

      var label = this.slides[this.index].getAttribute('data-slide-label') || '';
      var note = this.slides[this.index].getAttribute('data-slide-note') || '';

      if (this.captionTitle) this.captionTitle.textContent = label;
      if (this.captionNote) this.captionNote.textContent = note;

      if (this.status) {
        this.status.textContent = note ? label + '. ' + note : label;
      }
    };

    PurelaneCarousel.prototype.next = function () {
      this.show(this.index + 1);
    };

    PurelaneCarousel.prototype.resume = function () {
      this.stop();
      // Auto-advance is motion. If the visitor asked for less of it, the dots
      // still work but nothing moves on its own.
      if (prefersReducedMotion() || !this.visible || document.hidden) return;
      if (this.interval <= 0) return;
      this.timer = window.setInterval(this.next.bind(this), this.interval);
    };

    PurelaneCarousel.prototype.pause = function () {
      this.stop();
    };

    PurelaneCarousel.prototype.stop = function () {
      if (this.timer) {
        window.clearInterval(this.timer);
        this.timer = null;
      }
    };

    PurelaneCarousel.prototype.onVisibilityChange = function () {
      if (document.hidden) this.stop();
      else this.resume();
    };

    PurelaneCarousel.prototype.onMotionChange = function () {
      this.resume();
    };

    PurelaneCarousel.prototype.onDotClick = function (event) {
      var index = parseInt(event.currentTarget.getAttribute('data-index'), 10);
      this.show(index);
      this.resume();
    };

    PurelaneCarousel.prototype.onKeydown = function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (!this.dots.length) return;
      event.preventDefault();
      this.show(this.index + (event.key === 'ArrowRight' ? 1 : -1));
      this.dots[this.index].focus();
      this.resume();
    };

    return PurelaneCarousel;
  })();

  if (!window.customElements.get('purelane-carousel')) {
    window.customElements.define('purelane-carousel', PurelaneCarousel);
  }

  /* ----------------------------------------------------------------------
     <purelane-marquee>
     The reviews rail. The animation itself is CSS; this only owns the pause
     control, which WCAG 2.2.2 requires for anything that moves for more than
     five seconds and which the prototype did not have.
     ---------------------------------------------------------------------- */

  var PurelaneMarquee = (function () {
    function PurelaneMarquee() {
      return Reflect.construct(HTMLElement, [], PurelaneMarquee);
    }

    PurelaneMarquee.prototype = Object.create(HTMLElement.prototype);
    PurelaneMarquee.prototype.constructor = PurelaneMarquee;
    Object.setPrototypeOf(PurelaneMarquee, HTMLElement);

    PurelaneMarquee.prototype.connectedCallback = function () {
      this.toggle = this.querySelector('[data-marquee-toggle]');
      if (!this.toggle) return;

      this.label = this.querySelector('[data-marquee-label]');
      this.onToggle = this.onToggle.bind(this);
      this.toggle.addEventListener('click', this.onToggle);
      this.setPaused(false);
    };

    PurelaneMarquee.prototype.disconnectedCallback = function () {
      if (this.toggle) this.toggle.removeEventListener('click', this.onToggle);
    };

    PurelaneMarquee.prototype.onToggle = function () {
      this.setPaused(this.getAttribute('data-paused') !== 'true');
    };

    PurelaneMarquee.prototype.setPaused = function (paused) {
      this.setAttribute('data-paused', paused ? 'true' : 'false');
      this.toggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
      if (this.label) this.label.textContent = paused ? 'Play' : 'Pause';
    };

    return PurelaneMarquee;
  })();

  if (!window.customElements.get('purelane-marquee')) {
    window.customElements.define('purelane-marquee', PurelaneMarquee);
  }

  /* ----------------------------------------------------------------------
     Progress rail + header state
     The rail is built from the sections present on the page rather than
     declared, so adding, removing or reordering sections keeps it correct.
     ---------------------------------------------------------------------- */

  var rail = {
    root: null,
    links: [],
    targets: [],
    observer: null,

    build: function () {
      this.root = document.querySelector('[data-purelane-rail]');
      if (!this.root) return;

      this.targets = Array.prototype.slice.call(
        document.querySelectorAll('[data-rail-label][id]')
      );

      this.root.textContent = '';
      this.links = this.targets.map(function (section) {
        var link = document.createElement('a');
        link.href = '#' + section.id;
        link.setAttribute('aria-label', section.getAttribute('data-rail-label'));
        this.root.appendChild(link);
        return link;
      }, this);

      this.track();
    },

    // Mark the section currently crossing the upper third of the viewport.
    track: function () {
      if (!('IntersectionObserver' in window)) return;
      if (this.observer) this.observer.disconnect();
      if (!this.targets.length) return;

      var self = this;
      var active = new Set();

      this.observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) active.add(entry.target);
          else active.delete(entry.target);
        });

        var index = -1;
        self.targets.forEach(function (section, i) {
          if (active.has(section)) index = i;
        });
        if (index < 0) return;

        self.links.forEach(function (link, i) {
          link.classList.toggle('on', i === index);
          if (i === index) link.setAttribute('aria-current', 'true');
          else link.removeAttribute('aria-current');
        });
      }, { rootMargin: '-42% 0px -58% 0px', threshold: 0 });

      this.targets.forEach(function (section) { self.observer.observe(section); });
    }
  };

  // The nav pill lifts closer to the top once the page has moved.
  var header = {
    el: null,
    init: function () {
      this.el = document.querySelector('[data-purelane-header]');
      if (!this.el) return;
      this.onScroll = this.onScroll.bind(this);
      window.addEventListener('scroll', this.onScroll, { passive: true });
      this.onScroll();
    },
    onScroll: function () {
      var y = window.scrollY || window.pageYOffset;
      this.el.classList.toggle('up', y > 90);
    }
  };

  /* ----------------------------------------------------------------------
     Hero parallax
     Scroll-linked transform on the hero product stage. Writes only — no
     geometry is read in the frame callback, so it costs no forced layout.
     ---------------------------------------------------------------------- */

  var parallax = {
    targets: [],
    frame: null,

    init: function () {
      this.onScroll = this.onScroll.bind(this);
      this.render = this.render.bind(this);
      this.scan();
      window.addEventListener('scroll', this.onScroll, { passive: true });
      window.addEventListener('resize', this.onScroll, { passive: true });
    },

    scan: function () {
      this.targets = Array.prototype.slice.call(
        document.querySelectorAll('[data-purelane-parallax]')
      );
      if (this.targets.length) this.onScroll();
    },

    onScroll: function () {
      if (this.frame || prefersReducedMotion() || !this.targets.length) return;
      this.frame = window.requestAnimationFrame(this.render);
    },

    render: function () {
      this.frame = null;
      var y = window.scrollY || window.pageYOffset;

      this.targets.forEach(function (el) {
        var progress = Math.min(y / 700, 1);
        el.style.transform = 'translate3d(0,' + (-progress * 54).toFixed(2) + 'px,0) scale(' + (1 - progress * 0.06).toFixed(3) + ')';
        el.style.opacity = (1 - progress * 0.55).toFixed(3);
      });
    },

    reset: function (root) {
      (root || document).querySelectorAll('[data-purelane-parallax]').forEach(function (el) {
        el.style.transform = '';
        el.style.opacity = '';
      });
    }
  };

  /* ----------------------------------------------------------------------
     Boot + theme editor lifecycle
     ---------------------------------------------------------------------- */

  function boot() {
    bindReveals(document);
    scenes.init();
    parallax.init();
    rail.build();
    header.init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  document.addEventListener('shopify:section:load', function (event) {
    bindReveals(event.target);
    scenes.observe(event.target);
    parallax.scan();
    rail.build();
    header.init();
  });

  document.addEventListener('shopify:section:unload', function (event) {
    scenes.forget(event.target);
    parallax.scan();
    // Rebuild after the node is actually gone, or the removed section is still
    // in the DOM when the rail queries for it.
    window.setTimeout(function () { rail.build(); }, 0);
  });

  // Reordering keeps the same nodes but changes their document position, so
  // the scene sequence has to be re-derived.
  document.addEventListener('shopify:section:reorder', function () {
    scenes.zones.clear();
    scenes.current = 0;
    scenes.observe(document);
    parallax.scan();
    rail.build();
  });

  // Selecting a section in the editor scrolls to it; make sure anything that
  // was still waiting to reveal is shown rather than sitting invisible.
  document.addEventListener('shopify:section:select', function (event) {
    event.target.querySelectorAll('.rv').forEach(function (el) {
      el.classList.add('in');
    });
  });

  motionQuery.addEventListener && motionQuery.addEventListener('change', function () {
    if (prefersReducedMotion()) {
      parallax.reset(document);
      document.querySelectorAll('.purelane .rv').forEach(function (el) {
        el.classList.add('in');
      });
    }
  });
})();
