stages {
    stage("准备测试工作区") {
        steps {
            runjs("scripts/hello_world.js", "prepareWorkspace")
        }
    }
    stage("校验测试参数") {
        steps {
            runjs("scripts/hello_world.js", "validateInput", env.TEST_CASE_DURATION_MS)
        }
    }
    stage("执行 Hello World") {
        steps {
            runjs("scripts/hello_world.js", "helloWorld")
        }
    }
    stage("验证执行结果") {
        steps {
            runjs("scripts/hello_world.js", "verifyResult")
        }
    }
    stage("发布测试报告") {
        steps {
            runjs("scripts/hello_world.js", "publishReport")
        }
    }
}
post {
    always {
        stage("清理") {
            steps {
                runjs("scripts/hello_world.js", "cleanup")
            }
        }
    }
}
