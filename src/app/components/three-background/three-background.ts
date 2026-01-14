import { Component, ElementRef, ViewChild, AfterViewInit, OnDestroy, Inject, PLATFORM_ID, NgZone } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import * as THREE from 'three';

interface Particle {
    x: number;
    y: number;
    vx: number;
    vy: number;
}

@Component({
    selector: 'app-three-background',
    standalone: true,
    templateUrl: './three-background.html',
    styleUrl: './three-background.css'
})
export class ThreeBackgroundComponent implements AfterViewInit, OnDestroy {
    @ViewChild('rendererContainer', { static: true }) rendererContainer!: ElementRef;

    private scene!: THREE.Scene;
    private camera!: THREE.PerspectiveCamera;
    private renderer!: THREE.WebGLRenderer;

    private particlesData: Particle[] = [];
    private particleCount = 100; // Keep low for O(N^2) line checks
    private connectionDistance = 150;

    private particleSystem!: THREE.Points;
    private linesMesh!: THREE.LineSegments;

    private animationId!: number;
    private positions!: Float32Array; // Flattened positions for GPU
    private linePositions!: Float32Array; // Flattened line segments

    private mouseX = -9999;
    private mouseY = -9999;

    private observer!: MutationObserver;
    private isBrowser: boolean;

    constructor(@Inject(PLATFORM_ID) platformId: Object, private ngZone: NgZone) {
        this.isBrowser = isPlatformBrowser(platformId);
    }

    ngAfterViewInit() {
        if (this.isBrowser) {
            this.initThree();
            this.initThemeObserver();
            this.updateThemeColors(); // Initial set

            window.addEventListener('resize', this.onWindowResize.bind(this));
            document.addEventListener('mousemove', this.onDocumentMouseMove.bind(this));
            // Reset mouse on leave so interactions stop when not focused
            document.addEventListener('mouseleave', () => {
                this.mouseX = -9999;
                this.mouseY = -9999;
            });
        }
    }

    ngOnDestroy() {
        if (this.isBrowser) {
            window.removeEventListener('resize', this.onWindowResize.bind(this));
            document.removeEventListener('mousemove', this.onDocumentMouseMove.bind(this));

            if (this.animationId) {
                cancelAnimationFrame(this.animationId);
            }

            if (this.observer) {
                this.observer.disconnect();
            }

            if (this.renderer) {
                this.renderer.dispose();
            }
        }
    }

    private initThree() {
        this.scene = new THREE.Scene();

        // 2D-like Ortho or Perspective with fixed depth? 
        // Perspective is cooler for parallax, but for lines we want a flat plane usually.
        // Let's stick to Perspective but keep Z constant for logic, only vary visually or for layering.
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 1, 1000);
        this.camera.position.z = 400;

        // --- setup particles ---
        this.particlesData = [];
        const r = 800; // spread radius

        this.positions = new Float32Array(this.particleCount * 3);

        // Geometry for DOTS
        const dotsGeometry = new THREE.BufferGeometry();

        for (let i = 0; i < this.particleCount; i++) {
            const x = Math.random() * r - r / 2;
            const y = Math.random() * r - r / 2;
            const z = (Math.random() * r - r / 2) * 0.2; // Keep slightly flat in Z

            this.particlesData.push({
                x: x,
                y: y,
                vx: (Math.random() - 0.5) * 0.5, // Velocity
                vy: (Math.random() - 0.5) * 0.5
            });

            this.positions[i * 3] = x;
            this.positions[i * 3 + 1] = y;
            this.positions[i * 3 + 2] = z;
        }

        dotsGeometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

        // Material for DOTS
        const pMaterial = new THREE.PointsMaterial({
            size: 3,
            sizeAttenuation: true
        });

        this.particleSystem = new THREE.Points(dotsGeometry, pMaterial);
        this.scene.add(this.particleSystem);

        // --- setup lines ---
        const segments = this.particleCount * this.particleCount; // Max connections
        this.linePositions = new Float32Array(segments * 3);

        const linesGeometry = new THREE.BufferGeometry();
        linesGeometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3).setUsage(THREE.DynamicDrawUsage));

        const linesMaterial = new THREE.LineBasicMaterial({
            transparent: true,
            opacity: 0.2
        });

        this.linesMesh = new THREE.LineSegments(linesGeometry, linesMaterial);
        this.scene.add(this.linesMesh);

        // Renderer
        this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.rendererContainer.nativeElement.appendChild(this.renderer.domElement);

        this.ngZone.runOutsideAngular(() => {
            this.animate();
        });
    }

    private animate() {
        this.animationId = requestAnimationFrame(() => this.animate());

        const time = Date.now() * 0.001;

        // Update Particles
        let vertexpos = 0;
        let colorpos = 0;
        let numConnected = 0;

        for (let i = 0; i < this.particleCount; i++) {
            const particle = this.particlesData[i];

            // Move
            particle.x += particle.vx;
            particle.y += particle.vy;

            // Bounce off 'walls' (roughly)
            // Since we are in 3D, we just wrap around or bounce within a box
            if (particle.x < -400) particle.vx = Math.abs(particle.vx);
            if (particle.x > 400) particle.vx = -Math.abs(particle.vx);
            if (particle.y < -400) particle.vy = Math.abs(particle.vy);
            if (particle.y > 400) particle.vy = -Math.abs(particle.vy);

            // Mouse Interaction (Push away)
            // Project 3D position to screen space or just approximate?
            // Let's approximate by assuming Z=0 plane for mouse interactions for simplicity
            // The mouseX/Y provided by event listener are in Window coordinates, we need simplified world coords
            const dx = this.mouseX - particle.x;
            const dy = this.mouseY - particle.y;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (dist < 100) {
                const force = (100 - dist) / 100;
                particle.vx -= (dx / dist) * force * 0.5;
                particle.vy -= (dy / dist) * force * 0.5;
            }

            // Limit speed
            // particle.vx *= 0.99; // Friction? No, let them float forever

            // Update Actual Geometry
            this.positions[i * 3] = particle.x;
            this.positions[i * 3 + 1] = particle.y;
            // z stays same
        }

        (this.particleSystem.geometry.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;

        // Update Lines
        let lineIndex = 0;

        for (let i = 0; i < this.particleCount; i++) {
            for (let j = i + 1; j < this.particleCount; j++) {
                const p1 = this.particlesData[i];
                const p2 = this.particlesData[j];

                // Simple 2D distance check for performance (ignoring Z for connections is cleaner visual)
                const dx = p1.x - p2.x;
                const dy = p1.y - p2.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist < this.connectionDistance) {
                    // Add first point of line
                    this.linePositions[lineIndex * 3] = this.positions[i * 3];
                    this.linePositions[lineIndex * 3 + 1] = this.positions[i * 3 + 1];
                    this.linePositions[lineIndex * 3 + 2] = this.positions[i * 3 + 2];

                    // Add second point of line
                    this.linePositions[lineIndex * 3 + 3] = this.positions[j * 3];
                    this.linePositions[lineIndex * 3 + 4] = this.positions[j * 3 + 1];
                    this.linePositions[lineIndex * 3 + 5] = this.positions[j * 3 + 2];

                    lineIndex += 2;
                }
            }
        }

        this.linesMesh.geometry.setDrawRange(0, lineIndex);
        (this.linesMesh.geometry.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;

        // Gentle global rotation
        this.scene.rotation.y = time * 0.05;

        this.renderer.render(this.scene, this.camera);
    }

    private onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    private onDocumentMouseMove(event: MouseEvent) {
        // Map mouse to 3D world coordinates (roughly) at Z=0
        // Simplified: Just center-offset coordinates scaled roughly to the field of view at Z=0
        // Field of view width at Z=400 (camera pos) looking at Z=0?
        // This is an approximation
        const factor = 1;
        this.mouseX = (event.clientX - window.innerWidth / 2) * factor;
        this.mouseY = -(event.clientY - window.innerHeight / 2) * factor; // Invert Y
    }

    private initThemeObserver() {
        this.observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.type === 'attributes' && mutation.attributeName === 'data-theme') {
                    this.updateThemeColors();
                }
            });
        });

        this.observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme']
        });
    }

    private updateThemeColors() {
        // Wait for meshes to be ready
        if (!this.particleSystem || !this.linesMesh) return;

        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        const pMat = this.particleSystem.material as THREE.PointsMaterial;
        const lMat = this.linesMesh.material as THREE.LineBasicMaterial;

        if (isDark) {
            // Light particles
            pMat.color.setHex(0xa1a1aa);
            lMat.color.setHex(0xa1a1aa);
            lMat.opacity = 0.15;
        } else {
            // Dark particles
            pMat.color.setHex(0x111827);
            lMat.color.setHex(0x111827);
            lMat.opacity = 0.12;
        }
    }
}
