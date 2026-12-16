stages {
    stage("运行") {
        timeout(240000)
        steps {
            runjs("scripts/main.js", "run")
        }
    }
}
