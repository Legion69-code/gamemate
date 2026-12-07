# GameMate

Real-time gaming platform with Clans & Syndicates, WebRTC voice comms, community feed, and direct messaging — powered by a Node.js Express server and PocketBase.

## Project Structure

Every file and folder is organized so its purpose is clear at a glance:

```text
GameMate/
├── server.js                      # Production Node.js Express server & PocketBase reverse proxy
├── package.json                   # App metadata, npm scripts, and dependencies
├── package-lock.json              # Locked npm dependency versions
├── README.md                      # Project overview & directory guide (this file)
│
├── public/                        # Frontend web application (served by Express)
│   ├── index.html                 # Main SPA HTML layout & modals
│   ├── css/
│   │   └── styles.css             # Application styles & dynamic clan themes
│   ├── js/
│   │   └── app.js                 # Frontend logic (auth, clans, WebRTC voice, feed, DMs)
│   └── images/
│       ├── league-of-legends.jpg  # League of Legends cover artwork
│       ├── valorant-casual.jpg    # Valorant casual cover artwork
│       └── valorant-competitive.jpeg  # Valorant ranked cover artwork
│
├── test/
│   └── smoke.test.js              # Automated smoke tests (`npm test`)
│
├── scripts/
│   └── build-docker.sh            # Helper script to build and run the Docker container
│
├── k8s/
│   └── deployment.yaml            # Kubernetes PVC, Deployment, and LoadBalancer Service
│
├── .github/
│   └── workflows/
│       └── ci-cd.yml              # GitHub Actions CI/CD workflow
│
├── docs/
│   └── DEPLOYMENT.md              # Cloud & VPS production deployment guide
│
├── Dockerfile                     # Multi-stage container (Node.js + PocketBase)
├── docker-compose.yml             # Docker Compose service & persistent volume config
├── Jenkinsfile                    # Jenkins declarative CI/CD pipeline
├── .dockerignore                  # Files excluded from Docker build context
└── .gitignore                     # Files excluded from Git
```

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Run automated smoke tests
npm test

# 3. Start the production server (http://localhost:3000)
npm start
```

For Docker, Railway, Fly.io, Kubernetes, and VPS hosting guides, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
