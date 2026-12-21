stages {
    stage("刷写") {
        steps {
            runjs("scripts/entry.js", "run")
        }
    }
}
post {
    always {
        stage("清理") {
            steps {
                runjs("scripts/entry.js", "cleanup")
            }
        }
    }
}
