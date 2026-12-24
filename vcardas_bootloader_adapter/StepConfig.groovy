stages {
    stage("准备工程、识别控制器并适配 CAPL") {
        steps {
            runjs("scripts/entry.js", "prepare")
        }
    }
    stage("核验工具并打开任务工程") {
        steps {
            runjs("scripts/entry.js", "openTool")
        }
    }
    stage("清理旧模块并创建刷写阶段") {
        steps {
            runjs("scripts/entry.js", "beginExecution")
        }
    }
    stage("汇总并发布刷写执行报告") {
        steps {
            runjs("scripts/entry.js", "collectResults")
        }
    }
}
post {
    always {
        stage("停止测量、关闭软件并补收报告") {
            steps {
                runjs("scripts/entry.js", "cleanup")
            }
        }
    }
}
