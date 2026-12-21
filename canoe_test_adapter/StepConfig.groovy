// 阶段等待上限按用户要求放宽到工作流协议上限（内部系统：大工程/大批量用例执行不能被阶段超时掐断）。
// 2147483647 毫秒约 24.8 天，只作协议兜底；任务取消或停止仍立即生效。
stages {
    stage("准备 CANoe 工程列表") {
        timeout(2147483647)
        steps {
            runjs("scripts/canoe_test.js", "prepare", env.CANOE_PROJECT)
        }
    }
    stage("启动 CANoe") {
        timeout(2147483647)
        steps {
            runjs("scripts/canoe_test.js", "launch")
        }
    }
    stage("连接 Automation") {
        timeout(2147483647)
        steps {
            runjs("scripts/canoe_test.js", "connect")
        }
    }
    stage("创建 CANoe 工程执行阶段") {
        timeout(2147483647)
        steps {
            runjs("scripts/canoe_test.js", "beginExecution")
        }
    }
    stage("汇总 CANoe 执行结果") {
        timeout(2147483647)
        steps {
            runjs("scripts/canoe_test.js", "summarizeExecution")
        }
    }
}
post {
    always {
        stage("补收 CANoe 测试报告") {
            timeout(2147483647)
            steps {
                runjs("scripts/canoe_test.js", "collectArtifacts")
            }
        }
        stage("清理") {
            timeout(2147483647)
            steps {
                runjs("scripts/canoe_test.js", "cleanup")
            }
        }
    }
}
