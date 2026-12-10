// 阶段等待上限按用户要求放宽（内部系统：30 万条用例的执行不能被阶段超时掐断）。
// 「执行 Hello World」要按每条用例的模拟时长（0-60000 ms）逐条执行，7 天只作兜底；
// 其余阶段给出解析/发布大工程包所需的余量。
stages {
    stage("准备测试工作区") {
        timeout(600000)
        steps {
            runjs("scripts/hello_world.js", "prepareWorkspace")
        }
    }
    stage("校验测试参数") {
        timeout(1800000)
        steps {
            runjs("scripts/hello_world.js", "validateInput", env.TEST_CASE_DURATION_MS)
        }
    }
    stage("执行 Hello World") {
        timeout(604800000)
        steps {
            runjs("scripts/hello_world.js", "helloWorld")
        }
    }
    stage("验证执行结果") {
        timeout(1800000)
        steps {
            runjs("scripts/hello_world.js", "verifyResult")
        }
    }
    stage("发布测试报告") {
        timeout(7200000)
        steps {
            runjs("scripts/hello_world.js", "publishReport")
        }
    }
}
post {
    always {
        runjs("scripts/hello_world.js", "cleanup")
    }
}