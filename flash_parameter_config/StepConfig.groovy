stages {
    stage("运行") {
        timeout(600000)
        steps {
            runjs("scripts/main.js", "run")
        }
    }
}
