// 阶段等待上限按用户要求放宽（内部系统：大工程/大批量用例执行不能被阶段超时掐断）。
// 准备与启动类阶段 30 分钟、汇总结果 2 小时、补收报告 2 小时；都只是兜底。
stages {
    stage("准备 CANoe 工程列表") {
        timeout(1800000)
        steps {
            runjs("scripts/canoe_test.js", "prepare", env.CANOE_PROJECT)
        }
    }
    stage("启动 CANoe") {
        timeout(1800000)
        steps {
            runjs("scripts/canoe_test.js", "launch")
        }
    }
    stage("连接 Automation") {
        timeout(1800000)
        steps {
            runjs("scripts/canoe_test.js", "connect")
        }
    }
    stage("创建 CANoe 工程执行阶段") {
        timeout(1800000)
        steps {
            runjs("scripts/canoe_test.js", "beginExecution")
        }
    }
    stage("汇总 CANoe 执行结果") {
        timeout(7200000)
        steps {
            runjs("scripts/canoe_test.js", "summarizeExecution")
        }
    }
}
post {
    always {
        stage("补收 CANoe 测试报告") {
            timeout(7200000)
            steps {
                runjs("scripts/canoe_test.js", "collectArtifacts")
            }
        }
        runjs("scripts/canoe_test.js", "cleanup")
    }
}