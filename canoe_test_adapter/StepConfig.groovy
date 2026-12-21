stages {
    stage("准备 CANoe 工程列表") {
        steps {
            runjs("scripts/canoe_test.js", "prepare", env.CANOE_PROJECT)
        }
    }
    stage("启动 CANoe") {
        steps {
            runjs("scripts/canoe_test.js", "launch")
        }
    }
    stage("连接 Automation") {
        steps {
            runjs("scripts/canoe_test.js", "connect")
        }
    }
    stage("创建 CANoe 工程执行阶段") {
        steps {
            runjs("scripts/canoe_test.js", "beginExecution")
        }
    }
    stage("汇总 CANoe 执行结果") {
        steps {
            runjs("scripts/canoe_test.js", "summarizeExecution")
        }
    }
}
post {
    always {
        stage("补收 CANoe 测试报告") {
            steps {
                runjs("scripts/canoe_test.js", "collectArtifacts")
            }
        }
        stage("清理") {
            steps {
                runjs("scripts/canoe_test.js", "cleanup")
            }
        }
    }
}
