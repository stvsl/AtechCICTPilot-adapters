stages {
    stage("运行") {
        steps {
            runjs("scripts/main.js", "run")
        }
    }
}
