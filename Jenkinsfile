// =============================================================================
// GameMate Declarative CI/CD Pipeline (Jenkinsfile)
// Usage in Jenkins:
//   Pipeline -> Definition: "Pipeline script from SCM"
//   SCM: Git -> Repository URL -> Script Path: Jenkinsfile
//   Build Triggers: "GitHub hook trigger for GITScm polling"
// =============================================================================

pipeline {
    agent any

    // Automatically trigger pipeline when code is pushed to GitHub
    triggers {
        githubPush()
        // Fallback if Jenkins is running locally without a public webhook URL:
        // pollSCM('H/2 * * * *')
    }

    options {
        timestamps()
        buildDiscarder(logRotator(numToKeepStr: '10'))
        disableConcurrentBuilds()
        timeout(time: 15, unit: 'MINUTES')
    }

    environment {
        APP_NAME       = 'gamemate'
        IMAGE_NAME     = 'gamemate-app'
        IMAGE_TAG      = "${env.BUILD_NUMBER}"
        CONTAINER_NAME = 'gamemate-app'
        APP_PORT       = '3000'
        NODE_ENV       = 'production'
        PATH           = "${env.PATH};C:\\Users\\Shreyan\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin;C:\\Program Files\\Docker\\Docker\\resources\\bin"
    }

    stages {
        stage('1. Checkout SCM') {
            steps {
                echo "=== Checking out GameMate source code from GitHub ==="
                checkout scm
                script {
                    if (isUnix()) {
                        sh 'git log -n 3 --oneline'
                    } else {
                        bat 'git log -n 3 --oneline'
                    }
                }
            }
        }

        stage('2. Validate DevOps & YAML Files') {
            steps {
                echo "=== Validating Dockerfile, Jenkinsfile, and YAML manifests ==="
                script {
                    if (isUnix()) {
                        sh '''
                            test -f Dockerfile && echo "Dockerfile: OK"
                            test -f Jenkinsfile && echo "Jenkinsfile: OK"
                            test -f docker-compose.yml && echo "docker-compose.yml: OK"
                            test -f k8s/deployment.yaml && echo "k8s/deployment.yaml: OK"
                            node --check server.js && echo "server.js syntax: OK"
                        '''
                    } else {
                        bat '''
                            if not exist Dockerfile exit /b 1
                            if not exist Jenkinsfile exit /b 1
                            if not exist docker-compose.yml exit /b 1
                            if not exist k8s\\deployment.yaml exit /b 1
                            node --check server.js
                            echo All DevOps configuration files verified successfully.
                        '''
                    }
                }
            }
        }

        stage('3. Install Dependencies & Run Tests') {
            steps {
                echo "=== Installing Node.js dependencies and running smoke tests ==="
                script {
                    if (isUnix()) {
                        sh 'npm ci'
                        sh 'npm test'
                    } else {
                        bat 'npm ci'
                        bat 'npm test'
                    }
                }
            }
        }

        stage('4. Build Docker Image') {
            steps {
                echo "=== Building Docker image ${IMAGE_NAME}:${IMAGE_TAG} ==="
                script {
                    if (isUnix()) {
                        sh """
                            docker build -t ${IMAGE_NAME}:${IMAGE_TAG} -t ${IMAGE_NAME}:latest .
                            docker images ${IMAGE_NAME}
                        """
                    } else {
                        bat """
                            docker build -t ${IMAGE_NAME}:${IMAGE_TAG} -t ${IMAGE_NAME}:latest .
                            docker images ${IMAGE_NAME}
                        """
                    }
                }
            }
        }

        stage('5. Deploy Container') {
            steps {
                echo "=== Deploying ${CONTAINER_NAME} container on port ${APP_PORT} ==="
                script {
                    if (isUnix()) {
                        sh """
                            docker rm -f ${CONTAINER_NAME} || true
                            docker run -d \
                                --name ${CONTAINER_NAME} \
                                --restart unless-stopped \
                                -p ${APP_PORT}:3000 \
                                -v pb_data:/app/pb_data \
                                -e NODE_ENV=production \
                                ${IMAGE_NAME}:${IMAGE_TAG}
                            docker ps --filter "name=${CONTAINER_NAME}"
                        """
                    } else {
                        bat returnStatus: true, script: "docker rm -f ${CONTAINER_NAME}"
                        bat """
                            docker run -d --name ${CONTAINER_NAME} --restart unless-stopped -p ${APP_PORT}:3000 -v pb_data:/app/pb_data -e NODE_ENV=production ${IMAGE_NAME}:${IMAGE_TAG}
                            docker ps --filter "name=${CONTAINER_NAME}"
                        """
                    }
                }
            }
        }

        stage('6. Health Check & Verification') {
            steps {
                echo "=== Verifying GameMate /health endpoint ==="
                script {
                    if (isUnix()) {
                        sh """
                            sleep 5
                            curl -f http://localhost:${APP_PORT}/health
                        """
                    } else {
                        bat """
                            ping -n 6 127.0.0.1 >nul
                            curl -f http://localhost:${APP_PORT}/health
                        """
                    }
                }
            }
        }
    }

    post {
        success {
            echo "SUCCESS: GameMate Build #${env.BUILD_NUMBER} built, containerized, and verified!"
        }
        failure {
            echo "FAILED: GameMate Build #${env.BUILD_NUMBER} encountered an error. Check stage logs."
        }
        always {
            echo "Cleaning up dangling Docker images..."
            script {
                if (isUnix()) {
                    sh 'docker image prune -f || true'
                } else {
                    bat returnStatus: true, script: 'docker image prune -f'
                }
            }
        }
    }
}
